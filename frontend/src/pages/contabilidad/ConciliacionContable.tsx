/**
 * Conciliación banco → contabilidad (pantalla 50/50).
 *
 * Izquierda: los movimientos del estado de cuenta del banco. Derecha: cómo se
 * contabiliza el seleccionado. El sistema propone el match del XML por importe
 * (±10¢ pregunta) y fecha (±2 días); las comisiones y su IVA van a cuentas fijas.
 * Cada movimiento genera una póliza banco↔contraparte. La contabilidad se cuadra
 * contra el documento del banco, que es la fuente de la verdad del dinero.
 */
import { useEffect, useState, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { SelectorCuenta } from '@/components/SelectorCuenta';
import { CampoFecha, aTextoMx } from '@/components/CampoFecha';
import {
  Landmark, RefreshCw, Wand2, PlayCircle, Check, X, Upload, Settings2, Undo2, FileText, Link2, BookOpen,
  Sparkles, Coins, Trash2, Search, BookPlus, CheckCircle2, Scale, AlertTriangle, Plus,
} from 'lucide-react';
import { api } from '@/services/api';
import { confirmar } from '@/utils/avisos';
import { formatCuenta, useMascara } from '@/utils/cuenta';
import { aniosContables } from '@/utils/anios';
import { usePeriodoTrabajo } from '@/utils/periodoActivo';
import { ComboBuscable } from '@/components/ComboBuscable';
import { useCuentasFijas, AGRUPADOR, CuentaFija } from '@/hooks/useCuentasFijas';
import { ModalComisionAsistida, ModalPatronesComision, ModalAltaCuentaBanco, PanelDudaBbva, HistorialMovimiento } from './ConciliacionV12';

const money = (n: any) =>
  Number(n || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/**
 * Los meses que de verdad tienen facturas, del más nuevo al más viejo, como
 * «Noviembre/26».
 *
 * POR QUÉ MESES Y NO DOS FECHAS. Hay empresas que pagan facturas de hasta un
 * año atrás: con dos campos de fecha, dar con el periodo correcto es teclear
 * cuatro veces y equivocarse una. Con meses se elige y ya.
 *
 * La lista sale de las PROPIAS facturas pendientes, no de un calendario fijo:
 * así llega tan atrás como haga falta y no ofrece meses vacíos.
 */
function mesesConFacturas(facturas: Array<{ fecha?: string }>): string[] {
  const set = new Set<string>();
  for (const f of facturas) {
    const m = String(f.fecha || '').slice(0, 7);   // AAAA-MM
    if (m.length === 7) set.add(m);
  }
  return [...set].sort().reverse();
}

/** 'AAAA-MM' → 'Noviembre/26'. */
function etiquetaMes(m: string): string {
  const [a, mm] = m.split('-');
  return `${MESES[Number(mm)] || mm}/${a.slice(2)}`;
}

/**
 * El último día del mes, para que «hasta» INCLUYA el mes elegido.
 *
 * Se arma la cadena a mano, SIN `toISOString()`. Ese método pasa por UTC: en un
 * navegador con huso positivo, la medianoche local del 30 de noviembre es el 29
 * en UTC, y el filtro se comería el último día del mes. Las fechas fiscales no
 * se convierten de zona.
 *
 * `getDate()` sobre el día 0 del mes siguiente sí es seguro: da el número de
 * días del mes en hora local, que es un entero, no un instante.
 */
function finDeMes(m: string): string {
  const [a, mm] = m.split('-').map(Number);
  const dias = new Date(a, mm, 0).getDate();
  return `${a}-${String(mm).padStart(2, '0')}-${String(dias).padStart(2, '0')}`;
}

const CLASIF: Record<string, { txt: string; color: string }> = {
  cobro:          { txt: 'Cobro cliente',    color: 'bg-emerald-100 text-emerald-800' },
  pago:           { txt: 'Pago proveedor',   color: 'bg-rose-100 text-rose-800' },
  comision:       { txt: 'Comisión',         color: 'bg-amber-100 text-amber-800' },
  iva_comision:   { txt: 'IVA comisión',     color: 'bg-amber-100 text-amber-800' },
  traspaso:       { txt: 'Traspaso',         color: 'bg-sky-100 text-sky-800' },
  compra_tarjeta: { txt: 'Compra tarjeta',   color: 'bg-violet-100 text-violet-800' },
  interes_tarjeta:{ txt: 'Interés tarjeta',  color: 'bg-amber-100 text-amber-800' },
  pago_tarjeta:   { txt: 'Pago a tarjeta',   color: 'bg-teal-100 text-teal-800' },
  otro:           { txt: 'Otro',             color: 'bg-gray-100 text-gray-700' },
};
const EST: Record<string, { txt: string; color: string }> = {
  pendiente:     { txt: 'Sin analizar', color: 'text-gray-400' },
  sugerido:      { txt: 'Revisar ±10¢', color: 'text-amber-600' },
  confirmado:    { txt: 'Listo',        color: 'text-emerald-600' },
  contabilizado: { txt: 'Contabilizado', color: 'text-sky-700' },
  conciliado:    { txt: 'Conciliado',   color: 'text-teal-700' },
  omitido:       { txt: 'Omitido',      color: 'text-gray-400 line-through' },
};

/** Selector de cuenta contable BUSCABLE (por ID) — envuelve a SelectorCuenta, que
 *  trabaja por código, resolviendo código↔id y el alta de una cuenta nueva. */
function SelCuenta({ ctas, value, onChange, placeholder = '— cuenta —' }: {
  ctas: any[]; value: string; onChange: (id: string) => void; placeholder?: string;
}) {
  const [pend, setPend] = useState('');
  const codActual = ctas.find((c) => c.id === value)?.codigo || '';
  // Cuando una cuenta recién creada aparece en el catálogo, resuelve su id.
  useEffect(() => {
    if (pend) { const c = ctas.find((x) => x.codigo === pend); if (c) { onChange(c.id); setPend(''); } }
  }, [ctas, pend]);   // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <SelectorCuenta cuentas={ctas} value={pend || codActual} placeholder={placeholder}
      onChange={(cod) => { const c = ctas.find((x) => x.codigo === cod); if (c) onChange(c.id); else setPend(cod); }} />
  );
}

/**
 * LA DIFERENCIA CONTRA EL BANCO: dónde se asienta lo que las facturas no explican.
 *
 * Hay dos salidas, y no son equivalentes. Cuando las facturas suman MÁS que el
 * dinero, casi siempre es que la última se pagó (o se cobró) a medias: el saldo
 * pertenece a esa factura, en la cuenta de su propio proveedor o cliente, y la
 * factura tiene que volver a salir por el resto. Mandarlo a una cuenta de
 * balance lo saca del auxiliar del tercero, y entonces su saldo deja de ser lo
 * que se le debe.
 *
 * Por eso ésa es la opción PREDETERMINADA cuando el signo lo permite. La cuenta
 * de remanente sigue ahí para lo que de verdad ninguna factura explica —y es la
 * única salida cuando del banco salió de más, porque pagar una factura por
 * encima de su total no es un pago parcial de nada—.
 */
function Diferencia({ ctas, dif, monto, esCobro, ultima, ajustar, setAjustar, rem, setRem, remTxt, setRemTxt }: {
  ctas: any; dif: number; monto: number; esCobro: boolean;
  ultima: { id: string; nombre: string; total: number } | null;
  ajustar: boolean; setAjustar: (v: boolean) => void;
  rem: string; setRem: (v: string) => void;
  remTxt: string; setRemTxt: (v: string) => void;
}) {
  /* Sólo cuando las facturas suman MÁS, y sólo si cabe en la última. */
  const sePuede = !!ultima && dif > 0 && ultima.total - dif > 0;
  const usa = sePuede && ajustar;
  return (
    <div className="border border-amber-300 bg-amber-50 rounded p-2 space-y-1.5">
      <div className="text-xs text-amber-900">
        {dif > 0
          ? (esCobro
            ? <>Las facturas suman <b>{money(Math.abs(dif))}</b> más que el depósito: entró menos de lo facturado.</>
            : <>Las facturas suman <b>{money(Math.abs(dif))}</b> más que el retiro: el banco no lo pagó todo.</>)
          : (esCobro
            ? <>Al banco entraron <b>{money(Math.abs(dif))}</b> más que lo facturado.</>
            : <>Del banco salieron <b>{money(Math.abs(dif))}</b> más que lo facturado.</>)}
      </div>

      {sePuede && (
        <label className="flex items-start gap-2 text-xs text-amber-900 bg-white border border-amber-200 rounded p-2 cursor-pointer">
          <input type="checkbox" checked={ajustar} onChange={(e) => setAjustar(e.target.checked)} className="mt-0.5" />
          <span>
            <b>Aplicarlo a «{ultima!.nombre}»</b>, la última que elegiste: se {esCobro ? 'cobra' : 'paga'}{' '}
            <b>{money(ultima!.total - dif)}</b> de sus {money(ultima!.total)} y{' '}
            <b>se le queda un saldo de {money(dif)}</b>.
            <span className="block text-amber-800 mt-0.5">
              Esa factura no se marca saldada y vuelve a salir en la lista por el resto.
              {!esCobro && ' El IVA acreditable se toma en proporción a lo pagado.'}
            </span>
          </span>
        </label>
      )}

      {!usa && (
        <>
          <div className="text-xs text-amber-900">
            {sePuede
              ? 'O mándalo a una cuenta:'
              : (dif > 0
                ? <>Ese remanente se <b>abona</b> a la cuenta que teclees (otro acreedor asumió el resto).</>
                : <>Esa diferencia se <b>carga</b> a la cuenta que teclees (gasto no deducible, anticipo, deudor diverso).</>)}
          </div>
          <SelCuenta ctas={ctas} value={rem} onChange={setRem} placeholder="— cuenta del remanente —" />
          <input value={remTxt} onChange={(e) => setRemTxt(e.target.value)} maxLength={180}
            className="input w-full text-xs py-1"
            placeholder={esCobro
              ? (dif > 0 ? 'Diferencia del cobro (descuento o retención)' : 'Depósito sin factura que lo ampare')
              : (dif > 0 ? 'Remanente a cargo de otro acreedor' : 'Diferencia del egreso sin comprobante')} />
          <div className="text-[11px] text-amber-800">
            Al banco se le {esCobro ? 'carga el depósito' : 'abona el retiro'} real ({money(monto)}) y la
            diferencia queda en esa cuenta. Las facturas se marcan {esCobro ? 'cobradas' : 'pagadas'}.
          </div>
        </>
      )}
    </div>
  );
}

/**
 * La etiqueta de un campo que ya viene RELLENO, diciendo de dónde salió.
 *
 * Un campo que aparece lleno sin explicar por qué invita a dos reacciones malas:
 * desconfiar y volver a teclearlo, o aceptarlo sin mirar. Decir «de Asignación de
 * cuentas» convierte el relleno en una afirmación comprobable: si no es la que
 * toca, se sabe exactamente dónde se arregla para siempre.
 */
function DeLaAsignacion({ que, sug, elegida }: {
  que: string; sug: CuentaFija | null; elegida: string;
}) {
  return (
    <div className="text-xs text-gray-600 flex items-center gap-1.5 flex-wrap">
      <span>{que}</span>
      {sug && elegida === sug.id && (
        <span className="text-emerald-700 inline-flex items-center gap-0.5">
          <CheckCircle2 size={11} />
          de Asignación de cuentas{sug.asignada ? '' : ' · por agrupador del SAT'}
        </span>
      )}
      {sug && elegida && elegida !== sug.id && (
        <span className="text-amber-700">cambiada a mano (la de siempre es «{sug.codigo}»)</span>
      )}
      {!sug && (
        <span className="text-amber-700">
          sin asignar — elígela aquí, o fíjala en Asignación de cuentas → Cobros y pagos
        </span>
      )}
    </div>
  );
}

/**
 * Línea muda bajo el concepto de cada movimiento: su CUENTA CONTABLE contraparte
 * (cliente/proveedor casado, comisión, o la cuenta «otro» elegida) y el DOCUMENTO
 * con el que quedó ligado (UUID del CFDI o folio de la póliza). Sale de lo que ya
 * devuelve el backend por movimiento; así el egreso muestra su cuenta y su liga sin
 * tener que abrir el detalle.
 */
/**
 * EL RFC DE LA CONTRAPARTE, visible y capturable.
 *
 * Es el dato que decide el cotejo automatico: cuando el banco y el libro traen
 * RFC y no es el mismo, no se emparejan por mucho que el importe cuadre. Antes
 * no se veia en ningun sitio, asi que no habia forma de saber por que dos
 * renglones que "obviamente" eran el mismo no casaban.
 *
 * Se captura con un clic porque casi ningun banco mexicano lo manda: lo que se
 * lee del concepto es un regalo, no la norma.
 */
function RfcMov({ m, eid }: { m: any; eid: string }) {
  const qc = useQueryClient();
  const [editando, setEditando] = useState(false);
  const [txt, setTxt] = useState(m.rfc_contraparte || '');
  const [error, setError] = useState('');

  const guardar = async (valor: string) => {
    try {
      await api.setRfcMovimiento(m.id, valor.trim() || null);
      setEditando(false); setError('');
      qc.invalidateQueries({ queryKey: ['concil', eid] });
    } catch (e: any) {
      setError(e?.response?.data?.message || e?.message || 'No se pudo guardar.');
    }
  };

  if (editando) {
    return (
      <div onClick={(e) => e.stopPropagation()} className="mt-0.5">
        <input autoFocus value={txt} onChange={(e) => setTxt(e.target.value.toUpperCase())}
          onKeyDown={(e) => {
            if (e.key === 'Enter') guardar(txt);
            if (e.key === 'Escape') { setEditando(false); setTxt(m.rfc_contraparte || ''); setError(''); }
          }}
          onBlur={() => guardar(txt)}
          placeholder="RFC de la contraparte"
          className="w-40 px-1 py-0.5 text-[11px] font-mono border border-sky-400 rounded" />
        {error && <div className="text-[10px] text-rose-600">{error}</div>}
      </div>
    );
  }

  return (
    <button type="button"
      onClick={(e) => { e.stopPropagation(); setEditando(true); }}
      title={m.rfc_contraparte
        ? 'RFC de la contraparte. Si el libro tiene otro distinto, no se concilian solos.'
        : 'El banco no mando RFC en este movimiento. Puedes capturarlo.'}
      className={`mt-0.5 text-[11px] font-mono ${m.rfc_contraparte
        ? 'text-sky-700 hover:underline' : 'text-gray-300 hover:text-sky-600'}`}>
      {m.rfc_contraparte || '+ RFC'}
    </button>
  );
}

function ContraDoc({ m, mascara }: { m: any; mascara: string }) {
  const partes: string[] = [];
  const tit: string[] = [];
  if (m.clasificacion === 'cobro') {
    const n = m.nombre_receptor || m.rfc_receptor;
    if (n) { partes.push(n); tit.push(`Cliente: ${n}`); }
  } else if (m.clasificacion === 'pago') {
    const n = m.nombre_emisor || m.rfc_emisor;
    if (n) { partes.push(n); tit.push(`Proveedor: ${n}`); }
  } else if (m.clasificacion === 'comision') { partes.push('Comisiones bancarias'); }
  else if (m.clasificacion === 'iva_comision') { partes.push('IVA de comisiones'); }
  else if (m.contra_codigo) {
    partes.push(formatCuenta(m.contra_codigo, mascara));
    tit.push(`${m.contra_codigo} ${m.contra_nombre || ''}`.trim());
  }
  if (m.poliza_folio) { partes.push(`Pól. #${m.poliza_folio}`); tit.push(`Póliza #${m.poliza_folio}`); }
  else if (m.cfdi_uuid) { partes.push(`CFDI …${String(m.cfdi_uuid).slice(-6)}`); tit.push(`UUID: ${m.cfdi_uuid}`); }
  if (!partes.length) return null;
  return (
    <div className="text-[11px] text-gray-400 truncate flex items-center gap-1" title={tit.join(' · ') || partes.join(' · ')}>
      <Link2 size={10} className="shrink-0" /> {partes.join(' · ')}
    </div>
  );
}

export function ConciliacionContablePage() {
  const qc = useQueryClient();
  const mascara = useMascara();
  const [cuentaSel, setCuentaSel] = useState('');
  const [estadoSel, setEstadoSel] = useState('');
  const [selMov, setSelMov] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalComis, setModalComis] = useState(false);
  const [modalSubir, setModalSubir] = useState(false);
  const [ocultarConcil, setOcultarConcil] = useState(false);   // ocultar lo ya conciliado
  /* V1.2: filtro «Comisiones bancarias» (§5), ventana asistida, patrones y alta de cuenta (§6). */
  const [soloComisiones, setSoloComisiones] = useState(false);
  const [comisionMov, setComisionMov] = useState('');
  const [modalPatrones, setModalPatrones] = useState(false);
  const [modalAltaCuenta, setModalAltaCuenta] = useState(false);
  /* Buscar por texto en cada lado.
   *
   * ── PARA QUÉ ──
   * En un estado de 228 renglones, lo que sobra después de cotejar son las
   * comisiones, su IVA y los cargos sueltos del banco. Buscarlos a ojo y
   * marcarlos de uno en uno es el trabajo que nadie hace. Con el filtro se
   * escribe «comis», se marcan TODOS los que coinciden de un clic y se
   * contabilizan juntos como comisión.
   *
   * Busca en el concepto y también en el importe: «113.00» encuentra el cargo
   * aunque no recuerdes cómo se llama. */
  const [buscaBanco, setBuscaBanco] = useState('');
  const [buscaLibro, setBuscaLibro] = useState('');
  const [seleccion, setSeleccion] = useState<Set<string>>(new Set());   // conciliación manual por lote
  /* Las líneas de la 102 elegidas para el cotejo manual. Era UNA sola, y el
   * cotejo real casi nunca es uno a uno: varias liberaciones del banco contra
   * varias pólizas de ventas del mes. Ahora son varias de los dos lados. */
  const [selLineas, setSelLineas] = useState<Set<string>>(new Set());
  /* La vista previa antes de amarrar: cuántos de cada lado, cuánto suma cada uno
   * y cuánto falta o sobra. Conciliar no se deshace de a poquito, así que se
   * enseña lo que va a pasar antes de que pase. */
  const [previa, setPrevia] = useState(false);
  const [remanente, setRemanente] = useState(false);   // póliza única del remanente
  /* UNA póliza para varios movimientos contra varias facturas: el lado lo manda
   * la selección (retiros = pago a proveedores, depósitos = cobro de clientes). */
  const [facturasLote, setFacturasLote] = useState(false);
  /* Los seleccionados contra UNA cuenta contable: una póliza por movimiento. */
  const [cuentaLote, setCuentaLote] = useState(false);
  /* Reclasificar: sacar de la 102 lo que el banco no va a traer nunca. */
  const [reclas, setReclas] = useState(false);

  const cuentasQ = useQuery({ queryKey: ['bancos-cuentas'], queryFn: () => api.getCuentasBancarias() });
  const cuentas: any[] = cuentasQ.data?.data?.cuentas || [];
  const cid = cuentaSel || cuentas[0]?.id || '';
  const esTarjeta = cuentas.find((c) => c.id === cid)?.tipo === 'TARJETA_CREDITO';
  const cuenta = cuentas.find((c) => c.id === cid);

  const estadosQ = useQuery({ queryKey: ['bancos-estados', cid], queryFn: () => api.getEstadosBancarios(cid), enabled: !!cid });
  const estados: any[] = estadosQ.data?.data?.estados || [];
  const eid = estadoSel || estados[0]?.id || '';

  const movsQ = useQuery({ queryKey: ['concil', eid], queryFn: () => api.getConciliacion(eid), enabled: !!eid });
  const movs: any[] = movsQ.data?.data?.movimientos || [];

  const cfgQ = useQuery({ queryKey: ['bancos-config'], queryFn: () => api.getBancosConfig() });
  const cfg: any = cfgQ.data?.data || {};

  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const ctas: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);

  const libroQ = useQuery({ queryKey: ['libro', eid], queryFn: () => api.getLibroBanco(eid), enabled: !!eid });
  const libro: any[] = libroQ.data?.data?.lineas || [];

  // Un movimiento del banco está "conciliado" si ya se contabilizó o se cotejó.
  const conciliado = (m: any) => ['contabilizado', 'conciliado'].includes(m.concil_estado);
  /* El importe entra a la búsqueda sin formato («1180» y «1,180.00» encuentran
   * lo mismo), porque nadie teclea las comas. */
  const coincide = (txt: string, ...campos: Array<string | number | null | undefined>) => {
    const t = txt.trim().toLowerCase();
    if (!t) return true;
    const plano = t.replace(/[$,\s]/g, '');
    return campos.some((c) => {
      const v = String(c ?? '').toLowerCase();
      return v.includes(t) || (!!plano && v.replace(/[$,\s]/g, '').includes(plano));
    });
  };
  /* Comisión = ya clasificada como tal, o su concepto trae uno de los patrones de
   * la empresa. Sólo SUGIERE: registrarla es siempre un clic del usuario. */
  const patronesQ = useQuery({ queryKey: ['patrones-comision'], queryFn: () => api.getPatronesComision(), retry: false });
  const patrones: string[] = patronesQ.data?.data?.patrones || [];
  const sinAcento = (t: string) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const esComision = (m: any) => m.clasificacion === 'comision' || m.clasificacion === 'iva_comision'
    || patrones.some((p) => p && sinAcento(m.concepto).includes(sinAcento(p)));
  const comisionesPend = movs.filter((m) => esComision(m) && !conciliado(m) && m.concil_estado !== 'omitido').length;
  const movsVis = (ocultarConcil ? movs.filter((m) => !conciliado(m)) : movs)
    .filter((m: any) => !soloComisiones || esComision(m))
    .filter((m: any) => coincide(buscaBanco, m.concepto, m.referencia, m.deposito, m.retiro));
  const libroVis = (ocultarConcil ? libro.filter((l) => !l.empatado_con) : libro)
    .filter((l: any) => coincide(buscaLibro, l.concepto, l.poliza_concepto, l.folio, l.cargo, l.abono));
  const pendientes = movs.filter((m) => !conciliado(m) && m.concil_estado !== 'omitido').length;
  // Contador de avance: Banco = movimientos del estado conciliados/total; Cuenta =
  // partidas del libro (contabilidad) empatadas/total.
  const bancoConcil = movs.filter(conciliado).length;
  const cuentaConcil = libro.filter((l) => l.empatado_con).length;

  const sel = movs.find((m) => m.id === selMov) || null;
  const refetch = () => {
    qc.invalidateQueries({ queryKey: ['concil', eid] });
    qc.invalidateQueries({ queryKey: ['bancos-cuentas'] });
  };
  const correr = async (fn: () => Promise<any>, ok?: (r: any) => void) => {
    setBusy(true); setMsg('');
    try { const r = await fn(); ok?.(r); refetch(); }
    catch (e: any) { setMsg(e?.response?.data?.message || e.message || 'No se pudo.'); }
    finally { setBusy(false); }
  };

  const sugerirTodo = () => correr(() => api.sugerirConciliacion(eid), (r) => {
    const d = r?.data || {}; setMsg(`Revisados ${d.revisados}: ${d.confirmados} listos, ${d.sugeridos} por revisar (±10¢), ${d.comisiones} comisiones, ${d.otros} sin match.`);
  });
  const contabilizarTodo = () => correr(() => api.contabilizarEstado(eid), (r) => {
    const d = r?.data || {}; setMsg(`${d.contabilizadas} contabilizada(s).${d.errores?.length ? ` ${d.errores.length} con detalle pendiente.` : ''}`);
  });
  /* Relee los conceptos de un estado YA CARGADO. Los nuevos lo hacen al
   * importarse; esto es para los meses que ya estaban en la base. */
  const detectarRfc = () => correr(() => api.detectarRfcEstado(eid), (r) => {
    const d = r?.data || {};
    setMsg(d.encontrados
      ? `${d.encontrados} RFC encontrado(s) en el texto del banco, de ${d.revisados} movimiento(s).`
      : `Ninguno de los ${d.revisados} movimiento(s) trae un RFC escrito en el concepto. ` +
        'Puedes capturarlos a mano con «+ RFC» en cada renglon.');
  });

  /* ── Los totales de cada panel y la diferencia ────────────────────────────
   * Es lo primero que se mira al conciliar («¿cuadra o no cuadra?») y hasta
   * ahora había que sumarlo a mano o bajar al PDF. */
  const tot = useMemo(() => {
    const sum = (xs: any[], campo: string) =>
      xs.reduce((a: number, x: any) => a + (Number(x[campo]) || 0), 0);
    const depositos = sum(movs, 'deposito');
    const retiros = sum(movs, 'retiro');
    const cargos = sum(libro, 'cargo');
    const abonos = sum(libro, 'abono');
    /* En una cuenta de banco (activo) el depósito CARGA la 102. En una tarjeta
     * (pasivo) el lado se invierte, igual que en el cotejo. */
    const ladoBanco = esTarjeta ? abonos : cargos;
    return {
      depositos, retiros, cargos, abonos,
      diferencia: Math.round((depositos - ladoBanco) * 100) / 100,
    };
  }, [movs, libro, esTarjeta]);

  const cotejar = () => correr(() => api.cotejarConLibro(eid), (r) => {
    const d = r?.data || {}; setMsg(d.error ? d.error
      : `${d.conciliados} movimiento(s) empatados con la contabilidad. ${d.enLibroSinBanco} en el libro sin banco (en tránsito).`);
    qc.invalidateQueries({ queryKey: ['libro', eid] });
  });
  // TODO EN 1 CLIC: cotejar (empata con lo ya asentado, evita duplicar) → sugerir
  // (clasifica el resto) → contabilizar (crea las pólizas de lo confirmado).
  const conciliarTodo = () => correr(async () => {
    const c: any = await api.cotejarConLibro(eid);
    const s: any = await api.sugerirConciliacion(eid);
    const k: any = await api.contabilizarEstado(eid);
    return { c: c?.data || {}, s: s?.data || {}, k: k?.data || {} };
  }, (r) => {
    setMsg(`Conciliado en 1 paso: ${r.c.conciliados || 0} cotejado(s) con la contabilidad · ` +
      `${r.s.confirmados || 0} listo(s) y ${r.s.sugeridos || 0} por revisar (±10¢) · ` +
      `${r.k.contabilizadas || 0} póliza(s) creada(s).` +
      (r.k.errores?.length ? ` ${r.k.errores.length} con detalle pendiente.` : ''));
    qc.invalidateQueries({ queryKey: ['libro', eid] });
  });
  /* ── Conciliación MANUAL por lote (checkboxes a la izquierda) ──
   * Movimientos que el auto-clasificador deja en «Otro» (p. ej. comisiones cuyo
   * concepto es genérico «MOVIMIENTO BANCARIO») se marcan a mano y se contabilizan
   * en bloque. Cada uno genera su póliza comisión→banco. */
  const seleccionables = movsVis.filter((m) => !conciliado(m) && m.concil_estado !== 'omitido');
  const toggleSel = (id: string) => setSeleccion((s) => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n;
  });
  const toggleSelTodos = (on: boolean) => setSeleccion(on ? new Set(seleccionables.map((m) => m.id)) : new Set());
  const idsSel = () => [...seleccion].filter((id) => movs.some((m) => m.id === id && !conciliado(m)));

  /* Contabiliza EN BLOQUE lo que quedó sin conciliar, con la clasificación que
   * se le indique. El IVA de la comisión va aparte de la comisión porque el
   * banco lo cobra en su propio renglón y la cuenta es otra (acreditable), así
   * que son dos botones y no uno: se filtra «comis», se marcan, se
   * contabilizan; se filtra «iva», se marcan, se contabilizan. */
  const contabilizarSelComo = (clasificacion: 'comision' | 'iva_comision') => {
    const falta = clasificacion === 'comision' ? !cfg.comisionesCodigo : !cfg.ivaCodigo;
    if (falta) {
      setMsg('Primero elige las cuentas de comisiones (botón «Cuentas de comisiones»).');
      setModalComis(true);
      return;
    }
    const ids = idsSel();
    if (!ids.length) return;
    correr(async () => {
      let ok = 0; const errs: string[] = [];
      for (const id of ids) {
        await api.marcarMovimiento(id, { clasificacion, concilEstado: 'confirmado' });
        const r: any = await api.contabilizarMovimiento(id);
        if (r?.data?.error) errs.push(r.data.error); else ok++;
      }
      return { ok, errs };
    }, (r) => {
      setMsg(`${r.ok} movimiento(s) contabilizado(s) como ` +
        `${clasificacion === 'comision' ? 'comisión' : 'IVA de comisión'} en su póliza.` +
        (r.errs.length ? ` ${r.errs.length} con detalle: ${r.errs[0]}` : ''));
      setSeleccion(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };
  /* ── LOS SELECCIONADOS CONTRA UNA SOLA CUENTA ──
   *
   * Es el mismo asiento que hace el panel derecho con «Cuenta directa», repetido:
   * una póliza por movimiento, banco ↔ cuenta elegida. No se juntan en una sola
   * —para eso está «Póliza del remanente»— porque cada movimiento del banco
   * quiere su renglón en el auxiliar, que es lo que la conciliación del mes que
   * viene necesita para empatar.
   *
   * Se marca `clasificacion: 'otro'` además de la cuenta: sin eso, un movimiento
   * que el sugeridor dejó como «comisión» se iría por la regla de comisiones y
   * NO a la cuenta que el usuario acaba de elegir —la pantalla diría una cosa y
   * la póliza haría otra—. Los que ya traen un XML casado se saltan por omisión
   * (ver el modal): mandarlos a una cuenta genérica tira el enlace con el CFDI y
   * la subcuenta del tercero. */
  const contabilizarCuentaLote = (cuentaId: string, ids: string[]) => {
    if (!cuentaId || !ids.length) return;
    correr(async () => {
      let ok = 0; const errs: string[] = [];
      for (const id of ids) {
        await api.marcarMovimiento(id, { clasificacion: 'otro', contraCuentaId: cuentaId, concilEstado: 'confirmado' });
        const r: any = await api.contabilizarMovimiento(id, cuentaId);
        if (r?.data?.error) errs.push(r.data.error); else ok++;
      }
      return { ok, errs };
    }, (r) => {
      const cta = ctas.find((c: any) => c.id === cuentaId);
      setMsg(`${r.ok} movimiento(s) contabilizado(s) contra ${cta ? formatCuenta(cta.codigo, mascara) : 'la cuenta elegida'}`
        + `${cta?.nombre ? ` ${cta.nombre}` : ''}, una póliza cada uno.`
        + (r.errs.length ? ` ${r.errs.length} con detalle: ${r.errs[0]}` : ''));
      setCuentaLote(false);
      setSeleccion(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };

  const omitirSel = () => {
    const ids = idsSel();
    if (!ids.length) return;
    correr(async () => {
      for (const id of ids) await api.marcarMovimiento(id, { concilEstado: 'omitido' });
      return {};
    }, () => { setMsg(`${ids.length} movimiento(s) omitido(s).`); setSeleccion(new Set()); });
  };

  /* ── EL REMANENTE, EN UNA SOLA PÓLIZA ──
   * Terminado el cotejo sobran los depósitos chicos del mostrador: 176 que
   * suman $14,023.23. Uno por uno son 176 pólizas que nadie quiere ver, y nadie
   * va a elegir 176 veces la misma contracuenta. Van juntos: el lado del banco
   * sale de la suma y el usuario completa la contrapartida hasta cuadrar. */
  const contabilizarRemanente = (
    contrapartidas: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>,
    opts: { fecha?: string; concepto?: string },
  ) => {
    const ids = idsSel();
    if (!ids.length) return;
    correr(async () => {
      const r: any = await api.contabilizarRemanenteBanco(ids, contrapartidas, opts);
      return r?.data;
    }, (d: any) => {
      setMsg(`Póliza ${d?.folio ?? ''} creada por ${money(Number(d?.total) || 0)}: ` +
        `${d?.movimientos ?? 0} movimiento(s) del estado de cuenta quedaron contabilizados.`);
      setRemanente(false);
      setSeleccion(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };

  /* ── UNA póliza para VARIOS movimientos contra VARIAS facturas ──
   * Lo mismo que el panel de un movimiento, pero con la suma de lo seleccionado:
   * un paquete de facturas pagado en varios cargos del banco deja UNA póliza y
   * UN renglón por movimiento en el auxiliar —que es lo que la siguiente
   * conciliación necesita para empatar—. */
  const contabilizarFacturasLote = (payload: any) => {
    const ids = idsSel();
    if (!ids.length) return;
    correr(async () => {
      const r: any = await api.contabilizarFacturasLoteBanco(ids, payload);
      return r?.data;
    }, (d: any) => {
      setMsg(`Póliza ${d?.folio ?? ''} creada: ${d?.facturas ?? 0} factura(s) contra `
        + `${d?.movimientos ?? 0} movimiento(s) del estado de cuenta.`);
      setFacturasLote(false);
      setSeleccion(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };

  /* ── RECLASIFICAR líneas del auxiliar ──
   * Lo que el estado de cuenta no va a traer nunca (se pagó de otra cuenta, o la
   * póliza lo codificó mal) no puede quedarse en tránsito para siempre: se saca
   * de la 102 a la cuenta que el usuario elija, SIN tocar la póliza original. */
  const reclasificar = (cuentaDestinoId: string, opts: { concepto?: string; fecha?: string }) => {
    const ids = lineasSel.map((l: any) => l.id);
    if (!ids.length) return;
    correr(async () => {
      const r: any = await api.reclasificarLineasBanco(ids, cuentaDestinoId, opts);
      return r?.data;
    }, (d: any) => {
      setMsg(`Póliza ${d?.folio ?? ''} creada: ${d?.lineas ?? 0} línea(s) por ${money(Number(d?.total) || 0)} `
        + 'salieron de la cuenta del banco. Deshacer el grupo borra esta póliza.');
      setReclas(false); setSelLineas(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };

  /* ── Cotejo MANUAL: N del banco (izq.) ↔ M de la 102 (der.) ──
   * El usuario marca lo que corresponde de los dos lados —tres liberaciones de
   * 38.38 + 119.92 + 24.94 contra dos pólizas de ventas, por ejemplo— y las
   * amarra. Los importes pueden no cuadrar: en un corte sobran movimientos del
   * banco cuando los del auxiliar se acabaron, y eso es información, no un
   * error. La diferencia se enseña y el usuario decide. */
  const lineasSel = libro.filter((l: any) => selLineas.has(l.id) && !l.empatado_con);
  const sumaLineas = lineasSel.reduce(
    (a: number, l: any) => a + (Number(l.cargo) > 0 ? Number(l.cargo) : Number(l.abono)), 0);
  const movsSelPend = idsSel().map((id) => movs.find((m) => m.id === id)).filter(Boolean) as any[];
  const sumaSel = movsSelPend.reduce(
    (a, m) => a + (Number(m.deposito) > 0 ? Number(m.deposito) : Number(m.retiro)), 0);
  const diferencia = sumaSel - sumaLineas;
  // Los dos lados del banco, por separado: el cargo sale de los depósitos y el
  // abono de los retiros, y una selección puede traer de los dos.
  const sumaDepSel = movsSelPend.reduce((a, m) => a + (Number(m.deposito) || 0), 0);
  const sumaRetSel = movsSelPend.reduce((a, m) => a + (Number(m.retiro) || 0), 0);
  /* El lado de la selección, CONTANDO movimientos: comparar las sumas contra
   * cero fallaba en silencio si un importe venía negativo o en texto, y el botón
   * desaparecía sin decir por qué. Un movimiento cuenta del lado que trae. */
  const selConDep = movsSelPend.filter((m) => Number(m.deposito) > 0).length;
  const selConRet = movsSelPend.filter((m) => Number(m.retiro) > 0).length;
  const unLadoSel = movsSelPend.length > 0 && (selConDep === 0) !== (selConRet === 0);
  /* Se cuenta sobre `movsSelPend`, no sobre `seleccion`: lo ya contabilizado se
   * cae de la lista pendiente y dejaría los botones encendidos sin nada que
   * hacer —y el usuario viendo un «1 seleccionado» que no existe—. */
  const haySel = movsSelPend.length > 0;
  const puedeCotejarManual = movsSelPend.length > 0 && lineasSel.length > 0;
  const toggleLinea = (id: string) => setSelLineas((s) => {
    const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n;
  });
  const cotejarManual = () => {
    if (!puedeCotejarManual) return;
    correr(async () => {
      const r: any = await api.cotejarManualMovimientos(idsSel(), lineasSel.map((l: any) => l.id));
      if (r?.data?.error) throw new Error(r.data.error);
      return r?.data;
    }, (d: any) => {
      setMsg(`Conciliado a mano: ${d?.ok ?? 0} movimiento(s) del banco ↔ ${d?.lineas ?? 0} del auxiliar.` +
        (Math.abs(Number(d?.diferencia) || 0) > 0.01
          ? ` Quedó una diferencia de ${money(Number(d.diferencia))}.` : ' Los importes cuadran.'));
      setPrevia(false); setSelLineas(new Set()); setSeleccion(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };

  /* Borra la conciliación COMPLETA del estado de cuenta y lo deja como recién
   * subido: deshacer 228 renglones de uno en uno no es una opción. */
  const eliminarConciliacion = async () => {
    if (!eid) return;
    if (!await confirmar(
      `Se va a BORRAR la conciliación de este estado de cuenta:

· lo cotejado se desliga (sus pólizas NO se borran: son de la contabilidad)
· lo que se contabilizó desde aquí se borra CON su póliza
· las facturas y recibos marcados como pagados vuelven a quedar por pagar

El estado de cuenta y sus movimientos se conservan. ¿Continuar?`)) return;
    correr(() => api.eliminarConciliacionBancaria(eid), (r: any) => {
      const d = r?.data || {};
      setMsg(`Conciliación borrada: ${d.deshechos || 0} movimiento(s) liberado(s), `
        + `${d.polizasBorradas || 0} póliza(s) eliminada(s). El estado quedó como recién subido.`);
      setSelLineas(new Set()); setSeleccion(new Set());
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  };

  const setBancoCuenta = (id: string) => correr(() => api.actualizarCuentaBancaria(cid, { cuentaContableId: id || null }));
  const marcar = (id: string, data: any) => correr(() => api.marcarMovimiento(id, data));
  const contabilizar = (m: any, contraId?: string) => correr(
    () => api.contabilizarMovimiento(m.id, contraId),
    (r) => { const d = r?.data; if (d?.error) setMsg(d.error); else if (d?.folio) setMsg(`Póliza #${d.folio} creada.`); });
  /* UN movimiento repartido entre VARIAS cuentas. El renglón del banco lo pone
   * el servidor; aquí sólo viajan los que escribió el usuario. */
  const contabilizarDesglose = (
    m: any,
    desglose: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>,
    op: { fecha?: string; concepto?: string },
  ) => correr(
    () => api.contabilizarMovimiento(m.id, undefined, { desglose, ...op }),
    (r) => {
      const d = r?.data;
      if (d?.error) setMsg(d.error);
      else if (d?.folio) setMsg(`Póliza #${d.folio} creada con ${desglose.length} renglón(es) de desglose.`);
    });
  const contabilizarNomina = (m: any, reciboIds: string[]) => correr(
    () => api.contabilizarNominaMovimiento(m.id, reciboIds),
    (r) => { const d = r?.data; if (d?.error) setMsg(d.error); else if (d?.folio) setMsg(`Póliza #${d.folio} creada (pago de nómina).`); });
  const contabilizarEspecial = (m: any, payload: any) => correr(
    () => api.contabilizarEspecialMovimiento(m.id, payload),
    (r) => { const d = r?.data; if (d?.error) setMsg(d.error); else if (d?.folio) setMsg(`Póliza #${d.folio} creada.`); });
  /* El traspaso devuelve un AVISO largo —si amarró la otra punta o no— y hay que
   * enseñarlo entero: ahí está la diferencia entre «ya quedaron las dos» y «la
   * otra sigue suelta, no la contabilices otra vez». Además refresca las dos
   * listas, porque pudo tocar un movimiento de OTRO estado de cuenta. */
  const traspasar = (m: any, cuentaDestinoId: string) => correr(
    () => api.contabilizarTraspasoMovimiento(m.id, cuentaDestinoId),
    (r) => {
      const d = r?.data;
      if (d?.error) { setMsg(d.error); return; }
      setMsg(d?.aviso || `Póliza #${d?.folio} creada (traspaso).`);
      qc.invalidateQueries({ queryKey: ['bancos-cuentas'] });
      qc.invalidateQueries({ queryKey: ['libro', eid] });
    });
  const deshacer = (id: string) => correr(() => api.descontabilizarMovimiento(id));
  const descargarConcil = async () => {
    if (!eid) return;
    try { await api.descargarConciliacionBancaria(eid); }
    catch (e: any) { setMsg(e?.response?.data?.message || 'No se pudo generar el reporte de conciliación.'); }
  };

  return (
    <div className="p-4 space-y-3 max-w-[1400px]">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
            <Landmark size={22} className="text-emerald-600" /> Conciliación bancaria
          </h1>
          <p className="text-sm text-gray-500 mt-0.5">
            Cuadra el estado de cuenta contra los XML: el banco es la fuente del dinero. Cada movimiento genera su póliza.
          </p>
        </div>
        <button onClick={() => movsQ.refetch()} className="text-gray-500 hover:text-gray-700" title="Actualizar">
          <RefreshCw size={16} className={movsQ.isFetching ? 'animate-spin' : ''} />
        </button>
      </div>

      {/* Controles */}
      <div className="bg-white rounded-lg border shadow-sm p-3 flex flex-wrap items-center gap-2">
        <select value={cid} onChange={(e) => { setCuentaSel(e.target.value); setEstadoSel(''); setSelMov(''); setSeleccion(new Set()); setSelLineas(new Set()); }}
          className="border border-gray-300 rounded px-2 py-1.5 text-sm">
          {cuentas.length === 0 && <option value="">— no hay cuentas —</option>}
          {cuentas.map((c) => <option key={c.id} value={c.id}>{c.alias} · {c.banco_nombre}</option>)}
        </select>
        <button onClick={() => setModalAltaCuenta(true)} title="Agregar una cuenta bancaria con su cuenta contable, sin salir de aquí"
          className="flex items-center gap-1 text-sm border rounded px-2 py-1.5 hover:bg-gray-50">
          <Plus size={14} /> Agregar cuenta bancaria
        </button>
        <select value={eid} onChange={(e) => { setEstadoSel(e.target.value); setSelMov(''); setSeleccion(new Set()); setSelLineas(new Set()); }}
          className="border border-gray-300 rounded px-2 py-1.5 text-sm" disabled={!estados.length}>
          {estados.length === 0 && <option value="">— sin estados —</option>}
          {estados.map((e) => <option key={e.id} value={e.id}>{MESES[e.mes]} {e.anio}</option>)}
        </select>

        {/* Contador de avance: Banco (estado de cuenta) y Cuenta (contabilidad) */}
        {eid && (
          <div className="flex items-center gap-2 text-xs text-gray-600 border rounded-lg px-2.5 py-1 bg-gray-50">
            <span className="inline-flex items-center gap-1" title="Movimientos del estado de cuenta conciliados / total">
              <Landmark size={13} className="text-sky-600" /> Banco <b className="tabular-nums">{bancoConcil}/{movs.length}</b>
            </span>
            <span className="text-gray-300">·</span>
            <span className="inline-flex items-center gap-1" title="Partidas del libro (contabilidad) empatadas / total">
              <BookOpen size={13} className="text-violet-600" /> Cuenta <b className="tabular-nums">{cuentaConcil}/{libro.length}</b>
            </span>
          </div>
        )}

        <button onClick={() => setModalSubir(true)} disabled={!cid}
          className="flex items-center gap-1 text-sm border rounded px-2 py-1.5 hover:bg-gray-50 disabled:opacity-50"
          title={cid ? 'Subir un estado de cuenta' : 'Primero crea una cuenta de banco en Tesorería → Bancos'}>
          <Upload size={14} /> Subir estado
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button onClick={() => setModalComis(true)} className="flex items-center gap-1 text-sm border rounded px-2 py-1.5 hover:bg-gray-50">
            <Settings2 size={14} /> Cuentas de comisiones
          </button>
          <button onClick={conciliarTodo} disabled={busy || !eid}
            className="flex items-center gap-1.5 text-sm bg-emerald-600 text-white rounded-lg px-4 py-2 font-medium hover:opacity-90 disabled:opacity-50 shadow-sm"
            title="Todo en un clic: coteja con la contabilidad, sugiere y contabiliza lo confirmado">
            <Sparkles size={15} /> Conciliar todo
          </button>
          <button onClick={descargarConcil} disabled={!eid}
            className="flex items-center gap-1 text-sm border rounded px-2 py-1.5 hover:bg-gray-50 disabled:opacity-50"
            title="Descargar el documento de conciliación bancaria (PDF)">
            <FileText size={14} /> Conciliación PDF
          </button>
          {/* Empezar de cero. Va al final y en rojo tenue: borra pólizas, así que
              no debe quedar al lado del botón que se usa todos los días. */}
          <button onClick={eliminarConciliacion} disabled={busy || !eid}
            className="flex items-center gap-1 text-sm border border-rose-300 text-rose-700 rounded px-2 py-1.5 hover:bg-rose-50 disabled:opacity-50"
            title="Borra la conciliación de este estado de cuenta y lo deja como recién subido">
            <Trash2 size={14} /> Borrar conciliación
          </button>
        </div>
      </div>

      {/* Los tres pasos por separado (control fino) + ver sólo lo pendiente */}
      {eid && (
        <div className="flex flex-wrap items-center gap-2 px-1 text-xs">
          <span className="text-gray-400">Pasos sueltos:</span>
          <button onClick={cotejar} disabled={busy}
            className="flex items-center gap-1 border border-teal-300 text-teal-700 rounded px-2 py-1 hover:bg-teal-50 disabled:opacity-50"
            title="Empata los movimientos del banco con lo ya asentado en la 102">
            <Link2 size={12} /> Cotejar
          </button>
          <button onClick={sugerirTodo} disabled={busy}
            className="flex items-center gap-1 border border-amber-300 text-amber-700 rounded px-2 py-1 hover:bg-amber-50 disabled:opacity-50">
            <Wand2 size={12} /> Sugerir
          </button>
          <button onClick={detectarRfc} disabled={busy}
            className="flex items-center gap-1 border border-sky-300 text-sky-700 rounded px-2 py-1 hover:bg-sky-50 disabled:opacity-50"
            title="Relee el texto de cada movimiento y guarda el RFC que el banco haya escrito. Nunca inventa uno: si no esta escrito, se queda vacio.">
            <Search size={12} /> Detectar RFC
          </button>
          <button onClick={contabilizarTodo} disabled={busy}
            className="flex items-center gap-1 border border-emerald-300 text-emerald-700 rounded px-2 py-1 hover:bg-emerald-50 disabled:opacity-50">
            <PlayCircle size={12} /> Contabilizar
          </button>
          <label className="ml-auto flex items-center gap-1.5 text-gray-600 cursor-pointer"
            title="Enseña sólo las comisiones del banco (las clasificadas y las que traen un texto de comisión)">
            <input type="checkbox" checked={soloComisiones} onChange={(e) => setSoloComisiones(e.target.checked)} />
            Comisiones bancarias{comisionesPend > 0 && <span className="ml-1 px-1.5 rounded bg-amber-100 text-amber-800">{comisionesPend} por registrar</span>}
          </label>
          <button onClick={() => setModalPatrones(true)} className="text-gray-500 underline" title="Qué textos sugieren que un cargo es comisión">textos</button>
          <label className="flex items-center gap-1.5 text-gray-600 cursor-pointer">
            <input type="checkbox" checked={ocultarConcil} onChange={(e) => setOcultarConcil(e.target.checked)} />
            Ocultar lo ya conciliado (dejar sólo lo pendiente)
          </label>
        </div>
      )}

      {cuentas.length === 0 && (
        <p className="text-sm bg-amber-50 border border-amber-200 text-amber-900 rounded px-3 py-2">
          No hay cuentas de banco. Créala con <button onClick={() => setModalAltaCuenta(true)} className="underline font-medium">Agregar cuenta bancaria</button> (con
          su cuenta contable), sube el estado de cuenta y regresa a contabilizar.
        </p>
      )}

      {eid && <PanelDudaBbva estadoId={eid} onCambio={refetch} />}

      {/* Cuenta contable del banco (102-xx) + LO QUE SE HACE CON LA SELECCIÓN.
       *
       * Las dos cosas comparten renglón a propósito. El panel derecho contabiliza
       * UN movimiento —es su trabajo: enseñar el match del XML de ese renglón—, y
       * quien quería cancelar diez facturas de proveedor de un jalón terminaba
       * cancelando una, porque los botones de lote vivían escondidos dentro de la
       * cabecera del panel izquierdo y sólo salían después de marcar casillas.
       * Aquí se ven ANTES de marcar nada, apagados y diciendo qué falta, que es
       * como se descubre que la pantalla sabe hacerlo. */}
      <div className="bg-white rounded-lg border shadow-sm p-3 flex flex-wrap items-center gap-2 text-sm">
        <span className="text-gray-600">Cuenta contable del banco (102-xx):</span>
        {cuenta?.cuenta_contable_codigo
          ? <span className="font-mono font-semibold text-gray-800">{formatCuenta(cuenta.cuenta_contable_codigo, mascara)}</span>
          : <span className="text-rose-600">sin asignar — elígela para poder contabilizar</span>}
        <div className="w-72"><SelCuenta ctas={ctas} value={cuenta?.cuenta_contable_id || ''} onChange={setBancoCuenta} placeholder="— elegir cuenta de banco —" /></div>

        {eid && (
          <div className="ml-auto flex flex-wrap items-center gap-2 justify-end">
            <span className={`text-xs ${haySel ? 'text-emerald-700 font-medium' : 'text-gray-400'}`}>
              {haySel
                ? `${movsSelPend.length} seleccionado(s) · Σ ${money(sumaSel)}`
                : 'Marca movimientos a la izquierda y contabilízalos en bloque:'}
            </span>

            {/* Cuenta directa: los N seleccionados contra UNA cuenta, una póliza
                cada uno. Es el mismo asiento del panel derecho, repetido. */}
            <button onClick={() => setCuentaLote(true)} disabled={busy || !haySel}
              className="flex items-center gap-1 text-xs bg-slate-700 text-white rounded px-2 py-1 hover:opacity-90 disabled:opacity-40"
              title={haySel
                ? 'Manda TODOS los seleccionados contra una sola cuenta contable (una póliza por movimiento)'
                : 'Marca movimientos a la izquierda para mandarlos todos contra una misma cuenta'}>
              <BookOpen size={12} /> Cuenta directa
            </button>

            {/* Depósitos y retiros juntos no son ni un pago ni un cobro, pero el
                botón NO se esconde por eso: un botón que desaparece no se puede
                buscar. Sale apagado y el título dice qué falta. */}
            {!esTarjeta && (
              <button onClick={() => setFacturasLote(true)} disabled={busy || !unLadoSel}
                className="flex items-center gap-1 text-xs bg-indigo-600 text-white rounded px-2 py-1 hover:opacity-90 disabled:opacity-40"
                title={!haySel
                  ? 'Marca los retiros a la izquierda y elige aquí las facturas del proveedor que cancelan'
                  : !unLadoSel
                    ? 'La selección mezcla depósitos y retiros: una póliza de pago o de cobro va de un solo lado'
                    : selConRet > 0
                      ? 'UNA póliza: las facturas de proveedor que cancelan TODOS los retiros seleccionados, con su IVA acreditable'
                      : 'UNA póliza: las facturas emitidas que cobran TODOS los depósitos seleccionados'}>
                <FileText size={12} /> {selConDep > 0 ? 'Cobrar a clientes' : 'Cancelar proveedores'}
              </button>
            )}

            <button onClick={() => contabilizarSelComo('comision')} disabled={busy || !haySel}
              className="flex items-center gap-1 text-xs bg-amber-500 text-white rounded px-2 py-1 hover:opacity-90 disabled:opacity-40"
              title="Marca los seleccionados como comisión y crea su póliza (comisión → banco)">
              <Coins size={12} /> Comisión
            </button>
            <button onClick={() => contabilizarSelComo('iva_comision')} disabled={busy || !haySel}
              className="flex items-center gap-1 text-xs bg-violet-500 text-white rounded px-2 py-1 hover:opacity-90 disabled:opacity-40"
              title="Marca los seleccionados como IVA de comisión y crea su póliza (IVA acreditable → banco)">
              <Coins size={12} /> IVA de comisión
            </button>
            <button onClick={() => setRemanente(true)} disabled={busy || !haySel}
              className="flex items-center gap-1 text-xs bg-sky-600 text-white rounded px-2 py-1 hover:opacity-90 disabled:opacity-40"
              title="Contabiliza TODO lo seleccionado en UNA póliza: el banco sale de la suma y tú eliges la contrapartida">
              <BookPlus size={12} /> Póliza del remanente
            </button>
            <button onClick={omitirSel} disabled={busy || !haySel}
              className="text-xs border rounded px-2 py-1 hover:bg-gray-50 text-gray-600 disabled:opacity-40"
              title="Descartar los seleccionados">
              Omitir
            </button>
          </div>
        )}
      </div>

      {msg && <p className="text-sm bg-sky-50 border border-sky-200 text-sky-900 rounded px-3 py-2">{msg}</p>}

      {/* 50 / 50 */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* Izquierda: movimientos del banco */}
        <div className="bg-white rounded-lg border shadow-sm overflow-hidden">
          <div className="px-3 py-2 bg-slate-800 text-white flex items-center gap-2">
            <Landmark size={16} className="text-sky-300" />
            <span className="font-semibold text-sm">Estado de Cuenta Bancario</span>
            <span className="ml-auto text-[11px] text-slate-300 tabular-nums">
              {movs.length} movimiento(s)
            </span>
          </div>
          <div className="px-3 py-2 border-b text-xs text-gray-500 flex items-center gap-2 flex-wrap min-h-[34px]">
            <span>
              <b className="text-gray-700">Estado de cuenta</b> ·{' '}
              {buscaBanco.trim() ? `${movsVis.length} de ${movs.length}` : `${movs.length}`} movimiento(s)
              {pendientes > 0 ? ` · ${pendientes} por conciliar` : movs.length ? ' · todo conciliado ✓' : ''}
            </span>
            <span className="relative">
              <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
              <input value={buscaBanco} onChange={(e) => setBuscaBanco(e.target.value)}
                placeholder="comisión, IVA, importe…"
                className="border rounded pl-6 pr-6 py-1 text-xs w-44 focus:ring-1 focus:ring-emerald-400" />
              {buscaBanco && (
                <button onClick={() => setBuscaBanco('')} title="Quitar el filtro"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">×</button>
              )}
            </span>
            {/* Los BOTONES de la selección ya no viven aquí: subieron al renglón
                de la cuenta contable, arriba de los dos paneles. Aquí sólo cabían
                apretados y partidos en dos líneas, y sobre todo sólo APARECÍAN
                después de marcar algo —quien no sabía que podía marcar varios no
                se enteraba nunca, y acababa cancelando de uno en uno desde el
                panel derecho, que es de UN movimiento—. Queda el contador, que es
                lo que se pregunta mirando la lista. */}
            {seleccion.size > 0 && (
              <span className="ml-auto flex items-center gap-2">
                <span className="text-emerald-700 font-medium">
                  {seleccion.size} seleccionado(s) · Σ {money(sumaSel)}
                </span>
                <span className="text-gray-400">— las acciones están arriba ↑</span>
                <button onClick={() => setSeleccion(new Set())} className="text-gray-400 hover:text-gray-600">Limpiar</button>
              </span>
            )}
          </div>
          <div className="overflow-y-auto max-h-[70vh]">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-gray-600 sticky top-0">
                <tr>
                  <th className="px-2 py-1.5 w-8" title="Seleccionar para conciliación manual">
                    <input type="checkbox" aria-label="Seleccionar todos"
                      checked={seleccionables.length > 0 && seleccion.size >= seleccionables.length}
                      onChange={(e) => toggleSelTodos(e.target.checked)} disabled={!seleccionables.length} />
                  </th>
                  <th className="px-2 py-1.5 text-left text-xs font-semibold">Fecha</th>
                  <th className="px-2 py-1.5 text-left text-xs font-semibold">Concepto</th>
                  <th className="px-2 py-1.5 text-right text-xs font-semibold">{esTarjeta ? 'Cargo' : 'Depósito'}</th>
                  <th className="px-2 py-1.5 text-right text-xs font-semibold">{esTarjeta ? 'Pago' : 'Retiro'}</th>
                  <th className="px-2 py-1.5 text-left text-xs font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {movsVis.length === 0 && (
                  <tr><td colSpan={6} className="px-3 py-6 text-center text-gray-500">
                    {movs.length === 0
                      ? (eid ? 'Sin movimientos. Sube un estado o dale «Conciliar todo».' : 'Elige una cuenta y un estado.')
                      : 'Todo conciliado 🎉 — quita «Ocultar lo ya conciliado» para verlos.'}
                  </td></tr>
                )}
                {movsVis.map((m) => {
                  const c = CLASIF[m.clasificacion || 'otro'];
                  const e = EST[m.concil_estado || 'pendiente'];
                  return (
                    <tr key={m.id} onClick={() => setSelMov(m.id)}
                      className={`cursor-pointer ${selMov === m.id ? 'bg-emerald-100' : seleccion.has(m.id) ? 'bg-amber-50' : conciliado(m) ? 'bg-emerald-50/50 hover:bg-emerald-50' : 'hover:bg-gray-50'}`}>
                      <td className="px-2 py-1.5 align-top" onClick={(e) => e.stopPropagation()}>
                        {!conciliado(m) && m.concil_estado !== 'omitido' && (
                          <input type="checkbox" checked={seleccion.has(m.id)} onChange={() => toggleSel(m.id)}
                            aria-label="Seleccionar movimiento" />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-xs whitespace-nowrap align-top">{String(m.fecha).slice(0, 10)}</td>
                      <td className="px-2 py-1.5 text-xs max-w-[220px]">
                        <div className="truncate" title={m.concepto}>{m.concepto}</div>
                        <ContraDoc m={m} mascara={mascara} />
                        <RfcMov m={m} eid={eid} />
                      </td>
                      <td className={`px-2 py-1.5 text-right text-xs ${esTarjeta ? 'text-rose-700' : 'text-emerald-700'}`}>{Number(m.deposito) > 0 ? money(m.deposito) : ''}</td>
                      <td className={`px-2 py-1.5 text-right text-xs ${esTarjeta ? 'text-emerald-700' : 'text-rose-700'}`}>{Number(m.retiro) > 0 ? money(m.retiro) : ''}</td>
                      <td className="px-2 py-1.5 text-xs">
                        {m.clasificacion && <span className={`inline-block px-1.5 py-0.5 rounded ${c?.color} mr-1`}>{c?.txt}</span>}
                        <span className={e?.color}>{e?.txt}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {movs.length > 0 && (
            <div className="px-3 py-2 bg-slate-50 border-t flex items-center justify-between text-xs">
              <span className="text-gray-600">
                Total de depósitos: <b className="tabular-nums text-emerald-700">{money(tot.depositos)}</b>
              </span>
              <span className="text-gray-600">
                Total de retiros: <b className="tabular-nums text-rose-700">{money(tot.retiros)}</b>
              </span>
            </div>
          )}
        </div>

        {/* Derecha: la CONTABILIDAD de la 102 (cargos/abonos) para cotejar; arriba,
            la acción del movimiento elegido de la izquierda. */}
        <div className="space-y-3">
          {sel && (
            <div className="bg-white rounded-lg border shadow-sm p-4">
              <DetalleMov sel={sel} ctas={ctas} cfg={cfg} mascara={mascara} busy={busy} esTarjeta={esTarjeta}
                cuentasBanco={cuentas} cuentaActualId={cid}
                onConfirmar={() => marcar(sel.id, { concilEstado: 'confirmado' })}
                onOmitir={() => marcar(sel.id, { concilEstado: 'omitido' })}
                onContabilizar={(contraId?: string) => contabilizar(sel, contraId)}
                onContabilizarDesglose={(renglones: any[], op: any) => contabilizarDesglose(sel, renglones, op)}
                onContabilizarNomina={(reciboIds: string[]) => contabilizarNomina(sel, reciboIds)}
                onContabilizarEspecial={(payload: any) => contabilizarEspecial(sel, payload)}
                onTraspaso={(cuentaDestinoId: string) => traspasar(sel, cuentaDestinoId)}
                onDeshacer={() => deshacer(sel.id)}
                onAbrirComis={() => setModalComis(true)} />
              {!sel.poliza_id && esComision(sel) && (
                <button onClick={() => setComisionMov(sel.id)}
                  className="mt-3 w-full text-sm border border-amber-300 bg-amber-50 text-amber-900 rounded px-3 py-1.5 hover:bg-amber-100">
                  Registrar comisión con ventana asistida (CFDI, IVA y vista previa)
                </button>
              )}
              <div className="mt-3 border-t pt-2">
                <HistorialMovimiento movId={sel.id} metodo={sel.concil_metodo} algoritmo={sel.concil_algoritmo} docPendiente={sel.doc_pendiente} />
              </div>
            </div>
          )}

          {/* Cotejo manual N↔M: banco (izq.) ↔ auxiliar de la 102 (der.). */}
          {(movsSelPend.length > 0 || lineasSel.length > 0) && (
            <div className={`rounded-lg border p-3 text-sm flex items-center gap-2 flex-wrap ${
              puedeCotejarManual ? 'bg-amber-50 border-amber-200' : 'bg-gray-50 border-gray-200 text-gray-500'}`}>
              {puedeCotejarManual ? (
                <>
                  <span>
                    <b>{movsSelPend.length}</b> del banco (Σ <b>{money(sumaSel)}</b>)
                    {' ↔ '}
                    <b>{lineasSel.length}</b> del auxiliar (Σ <b>{money(sumaLineas)}</b>)
                    {Math.abs(diferencia) > 0.01
                      ? <span className="text-rose-600"> · diferencia {money(diferencia)}</span>
                      : <span className="text-emerald-700"> · cuadra ✓</span>}
                  </span>
                  <button onClick={() => setPrevia(true)} disabled={busy}
                    className="ml-auto flex items-center gap-1 bg-emerald-600 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
                    <Link2 size={14} /> Conciliar…
                  </button>
                </>
              ) : (
                <span className="flex items-center gap-1">
                  <Link2 size={13} />
                  {movsSelPend.length
                    ? `${movsSelPend.length} movimiento(s) del banco marcados (Σ ${money(sumaSel)}) — ahora marca a la derecha lo que les corresponde del auxiliar.`
                    : `${lineasSel.length} línea(s) del auxiliar marcadas (Σ ${money(sumaLineas)}) — ahora marca a la izquierda los movimientos del banco.`}
                </span>
              )}
            </div>
          )}

          <div className="bg-white rounded-lg border shadow-sm overflow-hidden">
            <div className="px-3 py-2 bg-slate-800 text-white flex items-center gap-2">
              <BookOpen size={16} className="text-violet-300" />
              <span className="font-semibold text-sm">Auxiliar de Cuentas Bancarias</span>
              <span className="ml-auto text-[11px] text-slate-300 tabular-nums">
                {libro.length} movimiento(s)
              </span>
            </div>
            <div className="px-3 py-2 border-b text-xs text-gray-500 flex items-center gap-2 flex-wrap min-h-[34px]">
              <BookOpen size={13} /> Auxiliar de la 102 ·{' '}
              {buscaLibro.trim() ? `${libroVis.length} de ${libro.length}` : `${libro.length}`} mov ·
              <span className="text-teal-700">{libro.filter((l: any) => l.empatado_con).length} ✓ empatado</span> /
              <span className="text-amber-600">{libro.filter((l: any) => !l.empatado_con).length} en tránsito</span>
              <span className="relative">
                <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-gray-400" />
                <input value={buscaLibro} onChange={(e) => setBuscaLibro(e.target.value)}
                  placeholder="folio, concepto, importe…"
                  className="border rounded pl-6 pr-6 py-1 text-xs w-40 focus:ring-1 focus:ring-emerald-400" />
                {buscaLibro && (
                  <button onClick={() => setBuscaLibro('')} title="Quitar el filtro"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600">×</button>
                )}
              </span>
              {lineasSel.length > 0 && (
                <span className="ml-auto flex items-center gap-2 flex-wrap justify-end">
                  <span className="text-emerald-700 font-medium">{lineasSel.length} marcada(s) · Σ {money(sumaLineas)}</span>
                  {/* Lo que el banco no va a traer nunca: sale de la 102 y se va a
                      la cuenta que el usuario elija, en UNA póliza de diario. */}
                  <button onClick={() => setReclas(true)} disabled={busy}
                    className="flex items-center gap-1 bg-rose-600 text-white rounded px-2 py-1 hover:opacity-90 disabled:opacity-50"
                    title="Saca estas líneas de la cuenta del banco y las manda a otra cuenta, en UNA póliza. Para lo que el estado de cuenta no va a traer nunca.">
                    <Undo2 size={12} /> Reclasificar
                  </button>
                  <button onClick={() => setSelLineas(new Set())} className="text-gray-400 hover:text-gray-600">Limpiar</button>
                </span>
              )}
            </div>
            <div className="overflow-y-auto max-h-[70vh]">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 text-gray-600 sticky top-0">
                  <tr>
                    <th className="px-2 py-1.5 w-8" title="Marca una o varias líneas para conciliarlas a mano con los movimientos del banco"></th>
                    <th className="px-2 py-1.5 text-left text-xs font-semibold">Fecha</th>
                    <th className="px-2 py-1.5 text-left text-xs font-semibold">Folio</th>
                    <th className="px-2 py-1.5 text-left text-xs font-semibold">Concepto</th>
                    <th className="px-2 py-1.5 text-right text-xs font-semibold">Cargo</th>
                    <th className="px-2 py-1.5 text-right text-xs font-semibold">Abono</th>
                    <th className="px-2 py-1.5 text-center text-xs font-semibold">Cotejo</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {libroVis.length === 0 && (
                    <tr><td colSpan={7} className="px-3 py-6 text-center text-gray-500">
                      {libro.length > 0 ? 'Todo empatado 🎉 — quita «Ocultar lo ya conciliado» para verlos.'
                        : !cuenta?.cuenta_contable_id ? 'Asigna la cuenta contable del banco (102) arriba.'
                        : libroQ.isFetching ? 'Cargando…'
                        : 'La 102 no tiene movimientos en este periodo. Dale «Conciliar todo» para generar las pólizas.'}
                    </td></tr>
                  )}
                  {libroVis.map((l) => (
                    <tr key={l.id} className={selLineas.has(l.id) ? 'bg-amber-50' : l.empatado_con ? 'bg-teal-50/50' : ''}>
                      <td className="px-2 py-1.5 align-top">
                        {!l.empatado_con && (
                          <input type="checkbox" checked={selLineas.has(l.id)}
                            onChange={() => toggleLinea(l.id)}
                            aria-label="Elegir línea para cotejo manual" />
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-xs whitespace-nowrap">{aTextoMx(l.fecha)}</td>
                      <td className="px-2 py-1.5 text-xs text-gray-500">#{l.folio}</td>
                      <td className="px-2 py-1.5 text-xs truncate max-w-[200px]" title={l.concepto || l.poliza_concepto}>{l.concepto || l.poliza_concepto}</td>
                      <td className="px-2 py-1.5 text-right text-xs">{Number(l.cargo) ? money(l.cargo) : ''}</td>
                      <td className="px-2 py-1.5 text-right text-xs">{Number(l.abono) ? money(l.abono) : ''}</td>
                      <td className="px-2 py-1.5 text-center text-xs">
                        {l.empatado_con ? <span className="text-teal-700">✓</span> : <span className="text-amber-600">tránsito</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {libro.length > 0 && (
              <div className="px-3 py-2 bg-slate-50 border-t flex items-center justify-between text-xs">
                <span className="text-gray-600">
                  Total de cargos: <b className="tabular-nums text-emerald-700">{money(tot.cargos)}</b>
                </span>
                <span className="text-gray-600">
                  Total de abonos: <b className="tabular-nums text-rose-700">{money(tot.abonos)}</b>
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── RESULTADO DE LA CONCILIACION ───────────────────────────────────
          Las tres cifras que se miran al final —cuanto cuadro, cuanto falta de
          cada lado— y la diferencia neta. Estaban repartidas por la pantalla:
          una en el contador de arriba, otra en cada cabecera, y la diferencia
          en ningun sitio. */}
      {eid && movs.length > 0 && (
        <div className="bg-white rounded-lg border shadow-sm overflow-hidden">
          <div className="px-3 py-2 bg-slate-800 text-white flex items-center gap-2">
            <Scale size={16} className="text-amber-300" />
            <span className="font-semibold text-sm">Resultado de la Conciliación</span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-4 divide-y md:divide-y-0 md:divide-x">
            <div className="p-4 flex items-center gap-3">
              <CheckCircle2 size={28} className="text-emerald-600 shrink-0" />
              <div>
                <div className="text-2xl font-bold tabular-nums text-gray-900">{bancoConcil}</div>
                <div className="text-[11px] text-gray-500 leading-tight">Conciliados<br />del estado de cuenta</div>
              </div>
            </div>
            <div className="p-4 flex items-center gap-3">
              <AlertTriangle size={28} className="text-amber-500 shrink-0" />
              <div>
                <div className="text-2xl font-bold tabular-nums text-gray-900">{pendientes}</div>
                <div className="text-[11px] text-gray-500 leading-tight">Por conciliar<br />en el banco</div>
              </div>
            </div>
            <div className="p-4 flex items-center gap-3">
              <BookOpen size={28} className="text-violet-500 shrink-0" />
              <div>
                <div className="text-2xl font-bold tabular-nums text-gray-900">
                  {libro.filter((l: any) => !l.empatado_con).length}
                </div>
                <div className="text-[11px] text-gray-500 leading-tight">En el libro<br />sin banco (en tránsito)</div>
              </div>
            </div>
            <div className="p-4 bg-slate-50">
              <div className="text-[11px] text-gray-500 mb-1">Resumen</div>
              <div className="flex justify-between text-xs text-gray-600">
                <span>Depósitos (banco)</span>
                <b className="tabular-nums">{money(tot.depositos)}</b>
              </div>
              <div className="flex justify-between text-xs text-gray-600">
                <span>{esTarjeta ? 'Abonos' : 'Cargos'} (auxiliar)</span>
                <b className="tabular-nums">{money(esTarjeta ? tot.abonos : tot.cargos)}</b>
              </div>
              <div className={`flex justify-between text-sm mt-1 pt-1 border-t font-semibold ${
                Math.abs(tot.diferencia) < 0.01 ? 'text-emerald-700' : 'text-rose-700'}`}>
                <span>Diferencia</span>
                <span className="tabular-nums">{money(tot.diferencia)}</span>
              </div>
            </div>
          </div>
        </div>
      )}

      {previa && (
        <PreviaCotejo
          movs={movsSelPend} lineas={lineasSel}
          sumaBanco={sumaSel} sumaLibro={sumaLineas} diferencia={diferencia}
          busy={busy} onCancelar={() => setPrevia(false)} onAceptar={cotejarManual}
          onQuitarMov={(id) => toggleSel(id)} onQuitarLinea={(id) => toggleLinea(id)} />
      )}

      {remanente && (
        <PolizaRemanente
          ctas={ctas} movs={movsSelPend} sumaDep={sumaDepSel} sumaRet={sumaRetSel}
          busy={busy} onCancelar={() => setRemanente(false)} onCrear={contabilizarRemanente} />
      )}

      {reclas && lineasSel.length > 0 && (
        <ReclasificarLineas
          ctas={ctas} lineas={lineasSel} suma={sumaLineas} cuentaBanco={libroQ.data?.data?.cuenta}
          busy={busy} onCancelar={() => setReclas(false)} onReclasificar={reclasificar}
          onQuitar={(id: string) => toggleLinea(id)} />
      )}

      {cuentaLote && movsSelPend.length > 0 && (
        <CuentaDirectaLote
          ctas={ctas} movs={movsSelPend} mascara={mascara} busy={busy}
          onCancelar={() => setCuentaLote(false)} onContabilizar={contabilizarCuentaLote}
          onQuitarMov={(id: string) => toggleSel(id)} />
      )}

      {facturasLote && movsSelPend.length > 0 && (
        <FacturasLote
          ctas={ctas} movs={movsSelPend} sumaDep={sumaDepSel} sumaRet={sumaRetSel}
          busy={busy} onCancelar={() => setFacturasLote(false)}
          onContabilizar={contabilizarFacturasLote} onQuitarMov={(id: string) => toggleSel(id)} />
      )}

      {comisionMov && <ModalComisionAsistida movId={comisionMov} onClose={() => setComisionMov('')} onListo={refetch} />}
      {modalPatrones && <ModalPatronesComision onClose={() => setModalPatrones(false)} onGuardado={() => qc.invalidateQueries({ queryKey: ['patrones-comision'] })} />}
      {modalAltaCuenta && <ModalAltaCuentaBanco onClose={() => setModalAltaCuenta(false)}
        onListo={(id) => { qc.invalidateQueries({ queryKey: ['bancos-cuentas'] }); setCuentaSel(id); setEstadoSel(''); }} />}
      {modalComis && <ModalComisiones ctas={ctas} cfg={cfg} onClose={() => setModalComis(false)}
        onSave={async (com: string | null, iva: string | null, inte: string | null, inv: any) => {
          await correr(async () => {
            await api.setCuentasComisiones(com, iva, inte);
            return api.setCuentasInversion(inv);
          }, (r: any) => {
            qc.invalidateQueries({ queryKey: ['bancos-config'] });
            qc.invalidateQueries({ queryKey: ['bancos-estados', cid] });
            const p = r?.data?.pendientes;
            if (p?.hechas) setMsg(`Cuentas guardadas. Se armaron ${p.hechas} póliza(s) automática(s) que esperaban${p.esperan ? `; ${p.esperan} siguen esperando` : ''}.`);
            else if (p?.esperan) setMsg(`Cuentas guardadas. ${p.esperan} póliza(s) automática(s) siguen esperando: revisa la cuenta contable de cada cuenta en Tesorería → Bancos.`);
          });
          setModalComis(false);
        }} />}
      {modalSubir && <ModalSubir cid={cid} onClose={() => setModalSubir(false)}
        onDone={() => { setModalSubir(false); qc.invalidateQueries({ queryKey: ['bancos-estados', cid] }); }} />}
    </div>
  );
}

/* ── Panel derecho ── */
function DetalleMov({ sel, ctas, cfg, mascara, busy, esTarjeta, cuentasBanco, cuentaActualId, onConfirmar, onOmitir, onContabilizar, onContabilizarDesglose, onContabilizarNomina, onContabilizarEspecial, onTraspaso, onDeshacer, onAbrirComis }: any) {
  const [contra, setContra] = useState('');
  const [modo, setModo] = useState<'cuenta' | 'desglose' | 'nomina' | 'ingreso' | 'proveedor' | 'cliente' | 'traspaso'>('cuenta');   // modo de la sección "otro"
  useEffect(() => { setModo('cuenta'); }, [sel.id]);   // al cambiar de movimiento, vuelve al modo base
  const dep = Number(sel.deposito) > 0;
  const monto = dep ? sel.deposito : sel.retiro;
  const clas = sel.clasificacion || 'otro';
  /* En tarjeta: deposito = CARGO (compra), retiro = PAGO. En un cargo, la
   * contraparte del CFDI es el proveedor (recibido). */
  const contraparte = (dep && !esTarjeta) ? sel.nombre_receptor : sel.nombre_emisor;
  const contraRfc = (dep && !esTarjeta) ? sel.rfc_receptor : sel.rfc_emisor;
  const etqMonto = esTarjeta ? (dep ? 'Cargo (compra) ' : 'Pago ') : (dep ? 'Depósito ' : 'Retiro ');
  const colorMonto = esTarjeta ? (dep ? 'text-rose-700' : 'text-emerald-700') : (dep ? 'text-emerald-700' : 'text-rose-700');
  const esCompraTarjeta = clas === 'compra_tarjeta';

  return (
    <div className="space-y-3 text-sm">
      <div>
        <div className="text-xs text-gray-500">{String(sel.fecha).slice(0, 10)}</div>
        <div className="font-medium text-gray-800">{sel.concepto}</div>
        <div className={`text-lg font-bold ${colorMonto}`}>
          {etqMonto}{money(monto)}
        </div>
      </div>

      {sel.poliza_id ? (
        sel.concil_estado === 'conciliado' ? (
          <div className="bg-teal-50 border border-teal-200 rounded p-3">
            <p className="text-teal-900 flex items-center gap-1.5"><Link2 size={15} /> Conciliado con la contabilidad — póliza #{sel.poliza_folio} (ya estaba asentada)</p>
            <button onClick={onDeshacer} disabled={busy} className="mt-2 flex items-center gap-1 text-xs text-rose-600 hover:underline">
              <Undo2 size={13} /> Deshacer el cotejo (no borra la póliza)
            </button>
          </div>
        ) : (
          <div className="bg-sky-50 border border-sky-200 rounded p-3">
            <p className="text-sky-900 flex items-center gap-1.5"><FileText size={15} /> Contabilizado — póliza #{sel.poliza_folio}</p>
            <button onClick={onDeshacer} disabled={busy} className="mt-2 flex items-center gap-1 text-xs text-rose-600 hover:underline">
              <Undo2 size={13} /> Deshacer (borra la póliza)
            </button>
          </div>
        )
      ) : (
        <>
          {/* Match de XML para cobro/pago/compra de tarjeta */}
          {(clas === 'cobro' || clas === 'pago' || esCompraTarjeta) && (
            <div className="border rounded p-3 space-y-1">
              <div className="text-xs text-gray-500">{clas === 'cobro' ? 'Cliente (XML emitido)' : 'Proveedor (XML recibido)'}</div>
              {sel.cfdi_uuid ? (
                <>
                  <div className="font-medium">{contraparte || contraRfc || '—'}</div>
                  <div className="text-xs text-gray-500 font-mono">{contraRfc}</div>
                  <div className="text-xs text-gray-600">XML: {money(sel.cfdi_total)} · {sel.cfdi_fecha}</div>
                  {Number(sel.concil_diff) > 0 && (
                    <div className="text-amber-700 text-xs mt-1">
                      Difiere por {money(sel.concil_diff)} del importe del banco. ¿Es el mismo?
                    </div>
                  )}
                </>
              ) : <div className="text-gray-400 text-xs">Sin XML casado.</div>}
            </div>
          )}

          {/* Compra de tarjeta: a qué gasto va (si no hay CFDI o para forzar la cuenta). */}
          {esCompraTarjeta && (
            <div className="border rounded p-3 space-y-1">
              <div className="text-xs text-gray-500">
                {sel.cfdi_uuid ? 'Con CFDI va a gasto + IVA acreditable / abona la tarjeta. Puedes forzar otra cuenta de gasto:' : 'Sin CFDI. Elige la cuenta de gasto (o se usa la de por defecto de la tarjeta):'}
              </div>
              <SelCuenta ctas={ctas} value={contra} onChange={setContra} />
            </div>
          )}

          {/* Interés de tarjeta → cuenta de intereses */}
          {clas === 'interes_tarjeta' && (
            <div className="border rounded p-3 text-xs">
              {cfg.interesesCodigo
                ? <>Va a <b>{formatCuenta(cfg.interesesCodigo, mascara)}</b> {cfg.interesesNombre} / abona la tarjeta</>
                : <span className="text-rose-600">Falta elegir la cuenta de intereses de tarjeta. <button onClick={onAbrirComis} className="underline">Elegir</button></span>}
            </div>
          )}

          {/* Pago a la tarjeta: se concilia contra el banco, no se asienta aquí. */}
          {clas === 'pago_tarjeta' && (
            <div className="border rounded p-3 text-xs bg-teal-50 border-teal-200 text-teal-900">
              Este pago abona a la tarjeta y sale del BANCO. Se contabiliza desde el estado del banco
              (ahí aparece como retiro) y aquí sólo se concilia con <b>Cotejar con el libro</b>.
            </div>
          )}

          {/* Comisión / IVA comisión */}
          {(clas === 'comision' || clas === 'iva_comision') && (
            <div className="border rounded p-3 text-xs">
              {clas === 'comision'
                ? (cfg.comisionesCodigo ? <>Va a <b>{formatCuenta(cfg.comisionesCodigo, mascara)}</b> {cfg.comisionesNombre}</> : <span className="text-rose-600">Falta elegir la cuenta de comisiones. <button onClick={onAbrirComis} className="underline">Elegir</button></span>)
                : (cfg.ivaCodigo ? <>Va a <b>{formatCuenta(cfg.ivaCodigo, mascara)}</b> {cfg.ivaNombre}</> : <span className="text-rose-600">Falta elegir la cuenta de IVA de comisiones. <button onClick={onAbrirComis} className="underline">Elegir</button></span>)}
            </div>
          )}

          {/* Otro: cuenta directa, o modos especiales según depósito/retiro */}
          {clas === 'otro' && (
            <div className="border rounded p-3 space-y-2">
              <div className="flex gap-1.5 flex-wrap">
                <ModoBtn activo={modo === 'cuenta'} onClick={() => setModo('cuenta')}>Cuenta directa</ModoBtn>
                {/* Un solo movimiento repartido entre VARIAS cuentas. «Cuenta
                    directa» sólo sabe mandar el total a una, y un pago de
                    impuestos trae por dentro el ISR, el IVA y las retenciones. */}
                <ModoBtn activo={modo === 'desglose'} onClick={() => setModo('desglose')}>Varias cuentas</ModoBtn>
                {/* Traspaso va en los DOS lados: un traspaso se ve como retiro
                    en el banco que entrega y como depósito en el que recibe, y
                    se puede asentar desde cualquiera de las dos puntas. */}
                <ModoBtn activo={modo === 'traspaso'} onClick={() => setModo('traspaso')}>Traspaso entre mis bancos</ModoBtn>
                {dep && <ModoBtn activo={modo === 'cliente'} onClick={() => setModo('cliente')}>Cliente (cobrar facturas)</ModoBtn>}
                {dep && <ModoBtn activo={modo === 'ingreso'} onClick={() => setModo('ingreso')}>Ingreso (con IVA)</ModoBtn>}
                {!dep && <ModoBtn activo={modo === 'nomina'} onClick={() => setModo('nomina')}>Nómina (pagar recibos)</ModoBtn>}
                {!dep && <ModoBtn activo={modo === 'proveedor'} onClick={() => setModo('proveedor')}>Proveedor (cancelar pasivo)</ModoBtn>}
              </div>
              {modo === 'cuenta' && (
                <>
                  <div className="text-xs text-gray-500">Sin match automático. Elige la cuenta contra la que va (cliente, deudor/acreedor diverso o cualquier cuenta):</div>
                  <SelCuenta ctas={ctas} value={contra} onChange={setContra} />
                  <div className="text-[11px] text-gray-400">
                    ¿Va contra más de una cuenta? Usa <b>Varias cuentas</b>.
                  </div>
                </>
              )}
              {modo === 'desglose' && (
                <>
                  <div className="text-xs text-gray-500">
                    La póliza, de frente: el renglón del banco ya está puesto por el importe
                    del estado de cuenta y no se toca. Completa los demás hasta que cuadre.
                  </div>
                  <EditorPolizaBanco
                    ctas={ctas} busy={busy} compacto esTarjeta={!!esTarjeta}
                    sumaDep={dep ? Number(monto) : 0}
                    sumaRet={dep ? 0 : Number(monto)}
                    fechaInicial={String(sel.fecha || '').slice(0, 10)}
                    conceptoInicial={String(sel.concepto || '').slice(0, 180)}
                    etiquetaDep={esTarjeta ? 'Tarjeta (pasivo) · pago' : 'Banco (102) · depósito'}
                    etiquetaRet={esTarjeta ? 'Tarjeta (pasivo) · compra' : 'Banco (102) · retiro'}
                    textoBoton="Contabilizar"
                    onCrear={(renglones, op) => onContabilizarDesglose(renglones, op)} />
                </>
              )}
              {modo === 'cliente' && dep && (
                <ClientePorCobrar ctas={ctas} monto={Number(monto)} busy={busy}
                  onContabilizar={(p: any) => onContabilizarEspecial({ modo: 'cliente_facturas', ...p })} />
              )}
              {modo === 'ingreso' && dep && (
                <IngresoConIva ctas={ctas} monto={Number(monto)} busy={busy}
                  onContabilizar={(p: any) => onContabilizarEspecial({ modo: 'ingreso', ...p })} />
              )}
              {modo === 'nomina' && !dep && (
                <NominaPorPagar monto={Number(monto)} busy={busy} onContabilizar={(ids: string[]) => onContabilizarNomina(ids)} />
              )}
              {modo === 'proveedor' && !dep && (
                <ProveedorPasivo ctas={ctas} monto={Number(monto)} busy={busy}
                  onContabilizar={(p: any) => onContabilizarEspecial({ modo: 'proveedor_facturas', ...p })} />
              )}
              {modo === 'traspaso' && (
                <TraspasoEntreBancos cuentas={cuentasBanco || []} cuentaActualId={cuentaActualId}
                  esDeposito={!!dep} monto={Number(monto)} mascara={mascara} busy={busy}
                  onContabilizar={(cuentaDestinoId: string) => onTraspaso(cuentaDestinoId)} />
              )}
            </div>
          )}

          {/* Acciones */}
          <div className="flex flex-wrap gap-2 pt-1">
            {sel.concil_estado === 'sugerido' && (
              <button onClick={onConfirmar} disabled={busy}
                className="flex items-center gap-1 text-sm bg-emerald-600 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
                <Check size={14} /> Sí, es el mismo
              </button>
            )}
            {clas !== 'pago_tarjeta' && !(clas === 'otro' && modo !== 'cuenta') && (
              <button onClick={() => onContabilizar((clas === 'otro' || esCompraTarjeta) ? (contra || undefined) : undefined)}
                disabled={busy || (clas === 'otro' && !contra)}
                className="flex items-center gap-1 text-sm bg-sky-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
                <PlayCircle size={14} /> Contabilizar
              </button>
            )}
            <button onClick={onOmitir} disabled={busy}
              className="flex items-center gap-1 text-sm border rounded px-3 py-1.5 hover:bg-gray-50 text-gray-600">
              <X size={14} /> Omitir
            </button>
          </div>
        </>
      )}
    </div>
  );
}

/* Botón de modo de la sección "otro". */
function ModoBtn({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: any }) {
  return (
    <button type="button" onClick={onClick}
      className={`text-xs rounded px-2.5 py-1 border ${activo ? 'bg-sky-600 text-white border-sky-600' : 'text-gray-600 hover:bg-gray-50'}`}>
      {children}
    </button>
  );
}

/* ── Sub-panel: depósito sin datos → ingreso con desglose de IVA ──
   Cargo Bancos / abono Ingresos (base) + abono IVA trasladado (IVA del total por la tasa). */
function IngresoConIva({ ctas, monto, busy, onContabilizar }: { ctas: any; monto: number; busy: boolean; onContabilizar: (p: any) => void }) {
  const [tasa, setTasa] = useState(0.16);
  const [ingresos, setIngresos] = useState('');
  const [iva, setIva] = useState('');
  const base = tasa > 0 ? Math.round((monto / (1 + tasa)) * 100) / 100 : monto;
  const ivaImp = Math.round((monto - base) * 100) / 100;
  const listo = !!ingresos && (tasa === 0 || !!iva);
  return (
    <div className="space-y-2">
      <div className="text-xs text-gray-500">Sin datos del depósito: regístralo como ingreso. Cargo Bancos / abono Ingresos + IVA trasladado.</div>
      <label className="block text-xs text-gray-600">Tasa de IVA
        <select value={tasa} onChange={(e) => setTasa(Number(e.target.value))} className="input w-full mt-0.5 text-sm">
          <option value={0.16}>16%</option>
          <option value={0.08}>8% (frontera)</option>
          <option value={0}>0% / Exento</option>
        </select>
      </label>
      <div className="text-xs text-gray-600">Cuenta de Ingresos</div>
      <SelCuenta ctas={ctas} value={ingresos} onChange={setIngresos} placeholder="— cuenta de ingresos —" />
      {tasa > 0 && (
        <>
          <div className="text-xs text-gray-600">Cuenta de IVA trasladado (cobrado)</div>
          <SelCuenta ctas={ctas} value={iva} onChange={setIva} placeholder="— IVA trasladado —" />
        </>
      )}
      <div className="text-xs text-gray-600 bg-slate-50 border rounded px-2 py-1">
        Depósito {money(monto)} = Base {money(base)}{tasa > 0 ? ` + IVA ${money(ivaImp)}` : ''}
      </div>
      <button onClick={() => onContabilizar({ tasa, ingresosCuentaId: ingresos, ivaCuentaId: iva || undefined })}
        disabled={busy || !listo}
        className="flex items-center gap-1 text-sm bg-sky-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
        <PlayCircle size={14} /> Contabilizar ingreso
      </button>
    </div>
  );
}

/* ── Sub-panel: TRASPASO entre cuentas propias ──
 *
 * El mismo dinero sale de un banco y entra en otro, y cada estado de cuenta trae
 * su renglón. No hay CFDI —nadie se factura a sí mismo—, así que los dos quedan
 * en «Otro». Aquí se elige la OTRA cuenta y el motor hace UNA póliza y marca las
 * DOS puntas: la de este estado contabilizada y la espejo conciliada contra la
 * misma póliza. Eso es lo que impide la duplicación que antes nadie detenía:
 * el candado anti-duplicado del motor es por UUID, y un traspaso no tiene.
 *
 * La tarjeta de crédito propia SÍ aparece en la lista: pagarla es un traspaso
 * (sale del banco, baja el pasivo) y el asiento es el mismo.
 */
function TraspasoEntreBancos(
  { cuentas, cuentaActualId, esDeposito, monto, mascara, busy, onContabilizar }:
  { cuentas: any[]; cuentaActualId: string; esDeposito: boolean; monto: number;
    mascara: any; busy: boolean; onContabilizar: (cuentaDestinoId: string) => void },
) {
  const [destino, setDestino] = useState('');
  const otras = (cuentas || []).filter((c: any) => c.id !== cuentaActualId);
  const elegida = otras.find((c: any) => c.id === destino);
  const sinCuentaContable = elegida && !elegida.cuenta_contable_id;

  return (
    <div className="space-y-2">
      <div className="text-xs text-gray-600">
        {esDeposito
          ? <>Este <b>depósito</b> viene de otra cuenta tuya. ¿De cuál?</>
          : <>Este <b>retiro</b> va a otra cuenta tuya. ¿A cuál?</>}
      </div>

      {otras.length === 0 ? (
        <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-2 py-1.5">
          Sólo tienes una cuenta dada de alta: no hay entre qué traspasar. Las cuentas se
          agregan en <b>Tesorería → Bancos</b>.
        </p>
      ) : (
        <>
          <select value={destino} onChange={(e) => setDestino(e.target.value)}
            className="border rounded px-2 py-1.5 text-sm w-full">
            <option value="">— elige la cuenta —</option>
            {otras.map((c: any) => (
              <option key={c.id} value={c.id}>
                {c.alias} · {c.banco_nombre}{c.tipo === 'TARJETA_CREDITO' ? ' (tarjeta)' : ''}
                {c.cuenta_contable_id ? '' : '  ⚠ sin cuenta contable'}
              </option>
            ))}
          </select>

          {sinCuentaContable && (
            <p className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded px-2 py-1.5">
              «{elegida.alias}» no tiene su cuenta contable ligada. Pónsela en
              <b> Tesorería → Bancos</b> y vuelve: sin ella no hay contra qué asentar.
            </p>
          )}

          {elegida && !sinCuentaContable && (
            <div className="text-xs bg-gray-50 border rounded px-2 py-1.5 space-y-0.5">
              <div className="font-medium text-gray-700">Una sola póliza, por las dos puntas:</div>
              <div>
                {esDeposito
                  ? <>cargo a <b>{formatCuenta(elegida.codigo_contable || '102', mascara)}</b> de esta cuenta / abono a la de «{elegida.alias}»</>
                  : <>cargo a la de <b>«{elegida.alias}»</b> / abono a esta cuenta</>}
                {' '}por <b>{money(monto)}</b>.
              </div>
              <div className="text-gray-500">
                Busco la otra punta en «{elegida.alias}» por el mismo importe y fecha cercana.
                Si la encuentro, queda conciliada con esta misma póliza y ya no se puede
                asentar dos veces. Si todavía no subes ese estado de cuenta, la póliza se hace
                igual y «Conciliar todo» la empatará cuando lo subas.
              </div>
            </div>
          )}

          <button onClick={() => onContabilizar(destino)} disabled={busy || !destino || !!sinCuentaContable}
            className="flex items-center gap-1 text-sm bg-sky-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
            <BookOpen size={14} /> Contabilizar el traspaso
          </button>
        </>
      )}
    </div>
  );
}

/* ── Sub-panel: retiro contra FACTURAS del proveedor (cancela el pasivo) ──
   Se eligen las facturas recibidas por pagar que cuadran con el egreso (filtro por
   proveedor y/o fecha). Cargo a la subcuenta del proveedor de cada factura + IVA
   acreditable (pagado) / abono Banco + IVA acreditable por pagar. Las marca pagadas
   para no dejarlas "volando" solo con el pasivo. El IVA sale del propio CFDI. */
function ProveedorPasivo({ ctas, monto, busy, renglones = 1, onContabilizar }: { ctas: any; monto: number; busy: boolean; renglones?: number; onContabilizar: (p: any) => void }) {
  const q = useQuery({ queryKey: ['facturas-por-pagar'], queryFn: () => api.getFacturasRecibidasPorPagar() });
  const todas: any[] = (q.data as any)?.data || [];
  const [rfc, setRfc] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());

  /* LAS CUENTAS DE IVA YA SE SABEN. Están en Asignación de cuentas → Cobros y
   * pagos, y son las mismas que usa el motor de pólizas. Pedirlas otra vez en
   * cada egreso no añade ninguna seguridad —la respuesta es siempre la misma— y
   * sí añade dos clics por movimiento. Se rellenan solas y se pueden cambiar. */
  const { resolver } = useCuentasFijas(ctas);
  const sugPag = resolver(AGRUPADOR.ivaPagado);
  const sugPp = resolver(AGRUPADOR.ivaPorPagar);
  const [ivaPag, setIvaPag] = useState('');
  const [ivaPp, setIvaPp] = useState('');
  const [tocado, setTocado] = useState(false);
  /* Sólo mientras nadie las haya tocado: si el usuario eligió otra cuenta a
   * propósito, que una respuesta tardía del servidor se la pisara sería lo
   * contrario de ayudar. */
  useEffect(() => {
    if (tocado) return;
    if (sugPag && !ivaPag) setIvaPag(sugPag.id);
    if (sugPp && !ivaPp) setIvaPp(sugPp.id);
  }, [sugPag?.id, sugPp?.id, tocado]);   // eslint-disable-line react-hooks/exhaustive-deps

  /* El remanente: la cuenta donde cae lo que las facturas no explican del retiro.
   * Se queda vacío mientras cuadre; en cuanto difiere, es lo único que falta para
   * poder contabilizar. */
  const [rem, setRem] = useState('');
  const [remTxt, setRemTxt] = useState('');

  const proveedores = Array.from(new Map(todas.map((f) => [f.rfc_emisor, f.nombre_emisor || f.rfc_emisor])).entries());
  /* `desde`/`hasta` son MESES ('AAAA-MM'). El `hasta` incluye el mes entero:
   * elegir Noviembre y perder las facturas del 30 sería una trampa. */
  const meses = mesesConFacturas(todas);
  const lista = todas.filter((f) =>
    (!rfc || f.rfc_emisor === rfc) &&
    (!desde || f.fecha >= `${desde}-01`) &&
    (!hasta || f.fecha <= finDeMes(hasta)));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const elegidas = todas.filter((f) => sel.has(f.id));
  const suma = elegidas.reduce((a, f) => a + Number(f.total || 0), 0);
  const sumaIva = elegidas.reduce((a, f) => a + Number(f.iva || 0), 0);
  const dif = Math.round((suma - monto) * 100) / 100;
  /* La MISMA tolerancia que el backend: un centavo por factura y uno por
   * renglon del banco. Si la pantalla fuera mas estricta pediria cuenta de
   * remanente para centavos que el backend se come en la linea del banco. */
  const tol = Math.max(0.02, 0.01 * (elegidas.length + renglones));
  const cuadra = Math.abs(dif) <= tol && sel.size > 0;
  /* «La última» es la última en PANTALLA, no la última que se marcó: es la que
   * se ve al final de la lista elegida, y es la que el backend recibe al final
   * del array. Cualquier otro criterio haría que la factura ajustada no fuera
   * la que la persona está mirando. */
  const ultima = elegidas.length
    ? { id: elegidas[elegidas.length - 1].id,
        nombre: elegidas[elegidas.length - 1].nombre_emisor || elegidas[elegidas.length - 1].rfc_emisor,
        total: Number(elegidas[elegidas.length - 1].total || 0) }
    : null;
  const [ajustar, setAjustar] = useState(true);
  const ajustable = !!ultima && dif > 0 && ultima.total - dif > 0;
  const usaAjuste = ajustable && ajustar;
  const listo = sel.size > 0 && !!ivaPag && !!ivaPp && (cuadra || usaAjuste || !!rem);
  return (
    <div className="space-y-2">
      <div className="text-xs text-gray-500">
        Elige las facturas del proveedor que cuadran con el egreso. Cargo Proveedores + IVA acreditable (pagado) / abono Banco + IVA acreditable por pagar. Se marcan pagadas (no dejan el pasivo volando).
      </div>
      <div className="flex gap-2 flex-wrap">
        <ComboBuscable className="flex-1 min-w-[9rem]" inputClassName="text-xs py-1"
          value={rfc} onChange={setRfc} placeholder="Todos los proveedores"
          opciones={[{ valor: '', etiqueta: 'Todos los proveedores' },
                     ...proveedores.map(([r, n]) => ({ valor: r, etiqueta: n, nota: r }))]} />
        <select value={desde} onChange={(e) => setDesde(e.target.value)}
          className="input text-xs py-1" title="Desde este mes">
          <option value="">Desde: lo más viejo</option>
          {meses.map((m) => <option key={m} value={m}>Desde {etiquetaMes(m)}</option>)}
        </select>
        <select value={hasta} onChange={(e) => setHasta(e.target.value)}
          className="input text-xs py-1" title="Hasta este mes (incluido)">
          <option value="">Hasta: lo más nuevo</option>
          {meses.map((m) => <option key={m} value={m}>Hasta {etiquetaMes(m)}</option>)}
        </select>
      </div>
      {q.isLoading ? (
        <p className="text-xs text-gray-500">Cargando facturas…</p>
      ) : lista.length === 0 ? (
        <p className="text-xs text-gray-400 italic">No hay facturas recibidas por pagar con ese filtro.</p>
      ) : (
        <div className="border rounded max-h-56 overflow-y-auto divide-y">
          {lista.map((f) => (
            <label key={f.id} className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-slate-50 cursor-pointer">
              <input type="checkbox" checked={sel.has(f.id)} onChange={() => toggle(f.id)} />
              <span className="flex-1 min-w-0 truncate">{f.nombre_emisor || f.rfc_emisor} <span className="text-gray-400">· {f.fecha} · {f.forma_pago || '—'}/{f.metodo_pago || '—'}</span></span>
              <span className="font-mono shrink-0">{money(Number(f.total))}<span className="text-gray-400"> · IVA {money(Number(f.iva))}</span></span>
            </label>
          ))}
        </div>
      )}
      <div className={`text-xs flex items-center justify-between ${cuadra ? 'text-emerald-700 font-medium' : 'text-gray-600'}`}>
        <span>Seleccionado: <b>{money(suma)}</b> (IVA {money(sumaIva)}) · Retiro: {money(monto)}</span>
        {sel.size > 0 && !cuadra && <span className="text-amber-700">Difiere {money(Math.abs(dif))}</span>}
      </div>
      {sel.size > 0 && !cuadra && (
        <Diferencia ctas={ctas} dif={dif} monto={monto} esCobro={false} ultima={ultima}
          ajustar={ajustar} setAjustar={setAjustar}
          rem={rem} setRem={setRem} remTxt={remTxt} setRemTxt={setRemTxt} />
      )}
      <DeLaAsignacion que="IVA acreditable (pagado)" sug={sugPag} elegida={ivaPag} />
      <SelCuenta ctas={ctas} value={ivaPag}
        onChange={(v) => { setTocado(true); setIvaPag(v); }}
        placeholder="— IVA acreditable pagado —" />
      <DeLaAsignacion que="IVA acreditable por pagar" sug={sugPp} elegida={ivaPp} />
      <SelCuenta ctas={ctas} value={ivaPp}
        onChange={(v) => { setTocado(true); setIvaPp(v); }}
        placeholder="— IVA acreditable por pagar —" />
      {/* EL ORDEN DEL ARRAY ES EL DE LA PANTALLA, no el de los clics: el backend
          toma «la última» del final de esta lista, así que las dos tienen que
          hablar del mismo renglón. */}
      <button onClick={() => onContabilizar({
        facturaIds: elegidas.map((f) => f.id),
        ivaPagadoCuentaId: ivaPag, ivaPorPagarCuentaId: ivaPp,
        ajusteFacturaId: usaAjuste ? ultima!.id : undefined,
        remanenteCuentaId: usaAjuste ? undefined : (rem || undefined),
        remanenteConcepto: usaAjuste ? undefined : (remTxt || undefined) })}
        disabled={busy || !listo}
        className="flex items-center gap-1 text-sm bg-sky-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
        <PlayCircle size={14} /> Contabilizar
      </button>
    </div>
  );
}

/* ── Sub-panel: depósito contra FACTURAS EMITIDAS (cobro) ──
   Se eligen las facturas emitidas por cobrar (filtro por cliente y/o fecha) que cuadran
   con el depósito. Cargo Banco / abono a la subcuenta del cliente de cada una; se marcan
   cobradas. No lleva IVA (el trasladado se reconoció al emitir).
   El remanente es el espejo del de proveedores: si las facturas suman MÁS que el
   depósito la diferencia se CARGA (descuento, retención, comisión del cobrador);
   si el depósito es mayor se ABONA (anticipo del cliente, otro deudor). */
function ClientePorCobrar({ ctas, monto, busy, renglones = 1, onContabilizar }: { ctas: any; monto: number; busy: boolean; renglones?: number; onContabilizar: (p: any) => void }) {
  const q = useQuery({ queryKey: ['facturas-por-cobrar'], queryFn: () => api.getFacturasEmitidasPorCobrar() });
  const todas: any[] = (q.data as any)?.data || [];
  const [rfc, setRfc] = useState('');
  const [desde, setDesde] = useState('');
  const [hasta, setHasta] = useState('');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [rem, setRem] = useState('');
  const [remTxt, setRemTxt] = useState('');

  const clientes = Array.from(new Map(todas.map((f) => [f.rfc_receptor, f.nombre_receptor || f.rfc_receptor])).entries());
  /* Igual que en proveedores: los filtros son MESES, y `hasta` incluye el mes
   * completo. Un cliente tambien liquida una factura de hace medio ano. */
  const meses = mesesConFacturas(todas);
  const lista = todas.filter((f) =>
    (!rfc || f.rfc_receptor === rfc) &&
    (!desde || f.fecha >= `${desde}-01`) &&
    (!hasta || f.fecha <= finDeMes(hasta)));
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const elegidas = todas.filter((f) => sel.has(f.id));
  const suma = elegidas.reduce((a, f) => a + Number(f.total || 0), 0);
  const dif = Math.round((suma - monto) * 100) / 100;
  /* La MISMA tolerancia que el backend: un centavo por factura y uno por
   * renglon del banco. Si la pantalla fuera mas estricta pediria cuenta de
   * remanente para centavos que el backend se come en la linea del banco. */
  const tol = Math.max(0.02, 0.01 * (elegidas.length + renglones));
  const cuadra = Math.abs(dif) <= tol && sel.size > 0;
  /* Igual que en proveedores: la última en PANTALLA, que es la que el backend
   * recibe al final del array. */
  const ultima = elegidas.length
    ? { id: elegidas[elegidas.length - 1].id,
        nombre: elegidas[elegidas.length - 1].nombre_receptor || elegidas[elegidas.length - 1].rfc_receptor,
        total: Number(elegidas[elegidas.length - 1].total || 0) }
    : null;
  const [ajustar, setAjustar] = useState(true);
  const ajustable = !!ultima && dif > 0 && ultima.total - dif > 0;
  const usaAjuste = ajustable && ajustar;
  return (
    <div className="space-y-2">
      <div className="text-xs text-gray-500">Elige las facturas emitidas que cuadran con el depósito. Cargo Banco / abono al Cliente de cada una. Se marcan cobradas.</div>
      <div className="flex gap-2 flex-wrap">
        <ComboBuscable className="flex-1 min-w-[9rem]" inputClassName="text-xs py-1"
          value={rfc} onChange={setRfc} placeholder="Todos los clientes"
          opciones={[{ valor: '', etiqueta: 'Todos los clientes' },
                     ...clientes.map(([r, n]) => ({ valor: r, etiqueta: n, nota: r }))]} />
        <select value={desde} onChange={(e) => setDesde(e.target.value)}
          className="input text-xs py-1" title="Desde este mes">
          <option value="">Desde: lo más viejo</option>
          {meses.map((m) => <option key={m} value={m}>Desde {etiquetaMes(m)}</option>)}
        </select>
        <select value={hasta} onChange={(e) => setHasta(e.target.value)}
          className="input text-xs py-1" title="Hasta este mes (incluido)">
          <option value="">Hasta: lo más nuevo</option>
          {meses.map((m) => <option key={m} value={m}>Hasta {etiquetaMes(m)}</option>)}
        </select>
      </div>
      {q.isLoading ? (
        <p className="text-xs text-gray-500">Cargando facturas…</p>
      ) : lista.length === 0 ? (
        <p className="text-xs text-gray-400 italic">No hay facturas emitidas por cobrar con ese filtro.</p>
      ) : (
        <div className="border rounded max-h-56 overflow-y-auto divide-y">
          {lista.map((f) => (
            <label key={f.id} className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-slate-50 cursor-pointer">
              <input type="checkbox" checked={sel.has(f.id)} onChange={() => toggle(f.id)} />
              <span className="flex-1 min-w-0 truncate">{f.nombre_receptor || f.rfc_receptor} <span className="text-gray-400">· {f.fecha} · {f.forma_pago || '—'}/{f.metodo_pago || '—'}</span></span>
              <span className="font-mono shrink-0">{money(Number(f.total))}</span>
            </label>
          ))}
        </div>
      )}
      <div className={`text-xs flex items-center justify-between ${cuadra ? 'text-emerald-700 font-medium' : 'text-gray-600'}`}>
        <span>Seleccionado: <b>{money(suma)}</b> · Depósito: {money(monto)}</span>
        {sel.size > 0 && !cuadra && <span className="text-amber-700">Difiere {money(Math.abs(dif))}</span>}
      </div>
      {sel.size > 0 && !cuadra && (
        <Diferencia ctas={ctas} dif={dif} monto={monto} esCobro ultima={ultima}
          ajustar={ajustar} setAjustar={setAjustar}
          rem={rem} setRem={setRem} remTxt={remTxt} setRemTxt={setRemTxt} />
      )}
      <button onClick={() => onContabilizar({
        facturaIds: elegidas.map((f) => f.id),
        ajusteFacturaId: usaAjuste ? ultima!.id : undefined,
        remanenteCuentaId: usaAjuste ? undefined : (rem || undefined),
        remanenteConcepto: usaAjuste ? undefined : (remTxt || undefined) })}
        disabled={busy || !(sel.size > 0 && (cuadra || usaAjuste || !!rem))}
        className="flex items-center gap-1 text-sm bg-sky-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
        <PlayCircle size={14} /> Contabilizar cobro
      </button>
    </div>
  );
}

/* ── Sub-panel: pago de nómina (recibos por pagar) ──
   Para un RETIRO sin match: se eligen los recibos timbrados que suman el egreso.
   Al contabilizar, el backend arma cargo 210.01 Nómina por pagar / abono Bancos. */
function NominaPorPagar({ monto, busy, onContabilizar }: { monto: number; busy: boolean; onContabilizar: (ids: string[]) => void }) {
  const q = useQuery({ queryKey: ['nomina-por-pagar'], queryFn: () => api.getNominaPorPagar() });
  const recibos: any[] = (q.data as any)?.data || [];
  const [sel, setSel] = useState<Set<string>>(new Set());
  const toggle = (id: string) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const suma = recibos.filter((r) => sel.has(r.recibo_id)).reduce((a, r) => a + Number(r.neto || 0), 0);
  const dif = Math.round((suma - monto) * 100) / 100;
  const cuadra = Math.abs(dif) <= 0.02 && sel.size > 0;
  return (
    <div className="space-y-2">
      <div className="text-xs text-gray-500">
        Elige los recibos que suman el pago. Al contabilizar: <b>cargo Nómina por pagar (210.01)</b> / abono Bancos.
      </div>
      {q.isLoading ? (
        <p className="text-xs text-gray-500">Cargando recibos…</p>
      ) : recibos.length === 0 ? (
        <p className="text-xs text-gray-400 italic">No hay recibos de nómina timbrados por pagar.</p>
      ) : (
        <div className="border rounded max-h-56 overflow-y-auto divide-y">
          {recibos.map((r) => (
            <label key={r.recibo_id} className="flex items-center gap-2 px-2 py-1 text-xs hover:bg-slate-50 cursor-pointer">
              <input type="checkbox" checked={sel.has(r.recibo_id)} onChange={() => toggle(r.recibo_id)} />
              <span className="flex-1 min-w-0 truncate">
                {r.nombre} <span className="text-gray-400">· {r.num_empleado} · per. {r.periodo_numero} · {r.fecha_fin}</span>
              </span>
              <span className="font-mono shrink-0">{money(Number(r.neto))}</span>
            </label>
          ))}
        </div>
      )}
      <div className={`text-xs flex items-center justify-between ${cuadra ? 'text-emerald-700 font-medium' : 'text-gray-600'}`}>
        <span>Seleccionado: <b>{money(suma)}</b> · Retiro: {money(monto)}</span>
        {sel.size > 0 && !cuadra && <span className="text-amber-700">Difiere {money(Math.abs(dif))}</span>}
      </div>
      <button onClick={() => onContabilizar(Array.from(sel))} disabled={busy || !cuadra}
        className="flex items-center gap-1 text-sm bg-sky-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
        <PlayCircle size={14} /> Contabilizar nómina
      </button>
    </div>
  );
}

/* ── Modal: cuentas de comisiones (primero una, después la otra) ── */
function ModalComisiones({ ctas, cfg, onClose, onSave }: any) {
  const [com, setCom] = useState(cfg.cuentaComisionesId || '');
  const [iva, setIva] = useState(cfg.cuentaIvaComisionesId || '');
  const [inte, setInte] = useState(cfg.cuentaInteresesId || '');
  const [ganados, setGanados] = useState(cfg.cuentaInteresesGanadosId || '');
  const [isr, setIsr] = useState(cfg.cuentaIsrRetenidoId || '');
  const [noDed, setNoDed] = useState(cfg.cuentaNoDeduciblesId || '');
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl p-5 w-full max-w-md space-y-4 max-h-[90vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-semibold text-gray-900">Cuentas de comisiones e intereses</h3>
        <p className="text-xs text-gray-500">Se eligen una vez y se aplican a comisiones (banco y tarjeta) e intereses de tarjeta.</p>
        <div>
          <label className="text-sm text-gray-700">1. Cuenta de comisiones (gasto)</label>
          <SelCuenta ctas={ctas} value={com} onChange={setCom} />
        </div>
        <div>
          <label className="text-sm text-gray-700">2. Cuenta de IVA de comisiones/intereses (acreditable)</label>
          <SelCuenta ctas={ctas} value={iva} onChange={setIva} />
        </div>
        <div>
          <label className="text-sm text-gray-700">3. Cuenta de intereses de tarjeta (gasto financiero)</label>
          <SelCuenta ctas={ctas} value={inte} onChange={setInte} />
        </div>
        <div className="border-t pt-3 space-y-3">
          <p className="text-sm font-medium text-gray-900">Inversiones y cargos con IVA</p>
          <p className="text-xs text-gray-500">
            Con éstas, al subir un estado de cuenta se arman solas la póliza de los rendimientos y la de
            los cargos que el banco factura aparte (Revolut: redondeos en Revpoints). Las que esperaban se
            arman al guardar.
          </p>
          <div>
            <label className="text-sm text-gray-700">4. Intereses ganados (ingreso por rendimientos, va por el bruto)</label>
            <SelCuenta ctas={ctas} value={ganados} onChange={setGanados} />
          </div>
          <div>
            <label className="text-sm text-gray-700">5. ISR retenido por el banco (a favor)</label>
            <SelCuenta ctas={ctas} value={isr} onChange={setIsr} />
          </div>
          <div>
            <label className="text-sm text-gray-700">6. Gastos no deducibles (cargo cuyo CFDI no salió a tu RFC)</label>
            <SelCuenta ctas={ctas} value={noDed} onChange={setNoDed} />
          </div>
        </div>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="text-sm border rounded px-3 py-1.5 hover:bg-gray-50">Cancelar</button>
          <button onClick={() => onSave(com || null, iva || null, inte || null,
              { interesesGanadosId: ganados || null, isrRetenidoId: isr || null, noDeduciblesId: noDed || null })}
            className="text-sm bg-emerald-600 text-white rounded px-3 py-1.5 hover:opacity-90">Guardar</button>
        </div>
      </div>
    </div>
  );
}

/* ── Modal: subir estado de cuenta desde aquí ── */
function ModalSubir({ cid, onClose, onDone }: any) {
  // El estado a subir arranca en el mes de trabajo (siguiente al último cerrado).
  const { anio, mes, setAnio, setMes } = usePeriodoTrabajo();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const subir = async () => {
    if (!cid) { setErr('Primero crea o elige una cuenta de banco (Tesorería → Bancos).'); return; }
    if (!archivo) { setErr('Elige el archivo del estado de cuenta (PDF, CSV o Excel).'); return; }
    setBusy(true); setErr('');
    try { await api.cargarEstadoDeCuenta({ cuentaId: cid, anio, mes, archivo }); onDone(); }
    catch (e: any) { setErr(e?.response?.data?.message || e.message || 'No se pudo cargar.'); }
    finally { setBusy(false); }
  };
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl p-5 w-full max-w-md space-y-3" onClick={(e) => e.stopPropagation()}>
        <h3 className="font-semibold text-gray-900">Subir estado de cuenta</h3>
        <div className="flex gap-2">
          <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="border rounded px-2 py-1.5 text-sm flex-1">
            {MESES.slice(1).map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
          </select>
          <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="border rounded px-2 py-1.5 text-sm w-28">
            {aniosContables().map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
        </div>
        <div className="flex items-center justify-between gap-2">
          <input type="file" accept=".pdf,.csv,.txt,.xlsx,.xls" onChange={(e) => setArchivo(e.target.files?.[0] || null)} className="text-sm" />
          <button type="button" onClick={() => api.descargarPlantillaEstado()}
            className="text-[11px] text-emerald-700 hover:underline shrink-0">↓ Plantilla Excel</button>
        </div>
        {err && <p className="text-xs text-rose-600">{err}</p>}
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="text-sm border rounded px-3 py-1.5 hover:bg-gray-50">Cancelar</button>
          <button onClick={subir} disabled={busy} className="text-sm bg-emerald-600 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
            {busy ? 'Subiendo…' : 'Subir'}
          </button>
        </div>
      </div>
    </div>
  );
}

export default ConciliacionContablePage;

/* ── Vista previa del cotejo manual ─────────────────────────────────────────
 *
 * Amarrar es fácil de hacer y laborioso de deshacer, así que antes de hacerlo
 * se enseña exactamente qué se va a conciliar contra qué: los renglones de los
 * dos lados, cuánto suma cada lado y cuánto falta o sobra.
 *
 * La diferencia NO impide aceptar. Cuando los movimientos del auxiliar se
 * acaban, los del banco que sobran se concilian igual y la diferencia es el
 * dato que se quería ver —es lo que después sale en el reporte de saldos
 * ajustados—. Lo que no puede pasar es que alguien la amarre sin enterarse.
 */
/* ═══════════════ PANTALLA DE PÓLIZA DEL REMANENTE ═══════════════
 *
 * Una póliza de verdad, con su cuadre a la vista. El renglón del banco NO se
 * toca: lo fija la suma de lo seleccionado, porque el dinero ya pasó por la
 * cuenta y ese importe es el único dato que no está a discusión. Debajo, los
 * renglones que el usuario agregue.
 *
 * El primer renglón nace con TODO el importe del lado contrario, que es el caso
 * de siempre —176 depósitos de mostrador contra una sola cuenta de ingresos—:
 * así basta elegir la cuenta y la póliza cuadra. Quien quiera partirlo en dos o
 * tres cuentas baja el importe y agrega renglones; el marcador de abajo dice
 * cuánto falta y el botón no se enciende hasta que la diferencia sea cero,
 * porque la base rechaza una póliza descuadrada con un error que no explica
 * nada.
 */
/* ── Modal: reclasificar líneas del auxiliar ──
 * Lo que el estado de cuenta no va a traer nunca. No se toca la póliza original:
 * se hace una de diario que saca el importe de la cuenta del banco y lo manda a
 * donde el usuario diga, por el lado contrario al que trae cada renglón. */
function ReclasificarLineas({ ctas, lineas, suma, cuentaBanco, busy, onCancelar, onReclasificar, onQuitar }: {
  ctas: any[]; lineas: any[]; suma: number; cuentaBanco: any; busy: boolean;
  onCancelar: () => void; onQuitar: (id: string) => void;
  onReclasificar: (cuentaDestinoId: string, opts: { concepto?: string; fecha?: string }) => void;
}) {
  const [destino, setDestino] = useState('');
  const [concepto, setConcepto] = useState('Reclasificación de la cuenta de banco');
  const [fecha, setFecha] = useState(
    lineas.length ? String(lineas[lineas.length - 1].fecha || '').slice(0, 10) : '');
  const yaConciliada = lineas.filter((l) => l.empatado_con).length;
  const puede = !!destino && !!fecha && lineas.length > 0 && !yaConciliada && !busy;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-3 border-b flex items-center gap-2">
          <Undo2 size={18} className="text-rose-600" />
          <div>
            <h3 className="font-semibold text-gray-800">Reclasificar líneas del auxiliar</h3>
            <p className="text-xs text-gray-500">
              Salen de {cuentaBanco?.codigo ? <b>{cuentaBanco.codigo}</b> : 'la cuenta del banco'} y se van a la
              cuenta que elijas, en UNA póliza de diario. La póliza original no se toca.
            </p>
          </div>
          <span className="ml-auto text-right">
            <span className="block text-[11px] text-gray-500 uppercase tracking-wide">Importe</span>
            <span className="text-xl font-bold text-rose-700">{money(suma)}</span>
          </span>
        </div>

        <div className="p-5 space-y-4">
          <div className="border rounded-lg overflow-hidden">
            <div className="px-3 py-1.5 bg-gray-50 text-xs text-gray-600 font-medium">
              Líneas que salen de la cuenta del banco
            </div>
            <div className="max-h-48 overflow-y-auto divide-y">
              {lineas.map((l) => (
                <div key={l.id} className="flex items-center gap-2 px-3 py-1.5 text-xs">
                  <span className="text-gray-500 shrink-0 w-20">{aTextoMx(String(l.fecha || '').slice(0, 10))}</span>
                  <span className="text-gray-400 shrink-0">#{l.folio}</span>
                  <span className="flex-1 min-w-0 truncate">{l.concepto || l.poliza_concepto || 'Movimiento'}</span>
                  <span className="font-mono shrink-0">
                    {Number(l.cargo) > 0 ? `cargo ${money(Number(l.cargo))}` : `abono ${money(Number(l.abono))}`}
                  </span>
                  {lineas.length > 1 && (
                    <button onClick={() => onQuitar(l.id)} title="Quitar de la selección"
                      className="text-gray-400 hover:text-rose-600 shrink-0">×</button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Cada renglón se revierte por el lado contrario: así la 102 queda limpia
              y la contrapartida se lleva el importe. */}
          <div className="text-xs text-gray-600 bg-slate-50 border rounded p-2">
            Cada renglón se asienta al revés en la cuenta del banco y por su lado original en la cuenta
            destino. El renglón viejo y el nuevo quedan conciliados entre ellos, así que ninguno de los
            dos vuelve a salir «en tránsito».
          </div>

          {yaConciliada > 0 && (
            <p className="text-xs text-rose-700">
              {yaConciliada} de las líneas marcadas ya están conciliadas en otro grupo. Quítalas de la selección.
            </p>
          )}

          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-gray-600">
              <span className="block mb-1">Fecha de la póliza</span>
              <CampoFecha value={fecha} onChange={setFecha} className="w-40" />
            </label>
            <label className="text-xs text-gray-600 flex-1 min-w-[16rem]">
              <span className="block mb-1">Concepto</span>
              <input value={concepto} onChange={(e) => setConcepto(e.target.value)} maxLength={180}
                className="border rounded px-2 py-1.5 text-sm w-full" />
            </label>
          </div>
          <div>
            <div className="text-xs text-gray-600 mb-1">Cuenta a la que se reclasifica</div>
            <SelCuenta ctas={ctas} value={destino} onChange={setDestino} placeholder="— cuenta destino —" />
          </div>
        </div>

        <div className="px-5 py-3 border-t flex justify-end gap-2">
          <button onClick={onCancelar} disabled={busy}
            className="border rounded px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
          <button onClick={() => onReclasificar(destino, { concepto, fecha })} disabled={!puede}
            className="flex items-center gap-1 text-sm bg-rose-600 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
            <PlayCircle size={14} /> Crear la póliza
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Modal: VARIOS movimientos contra UNA cuenta contable ────────────────────
 *
 * ── QUÉ RESUELVE ──
 * Nueve comisiones de transferencia de $3.00 y sus nueve IVA de $0.48 son
 * dieciocho veces el mismo gesto: elegir la cuenta y darle contabilizar. El
 * panel derecho sólo sabe hacerlo de uno en uno porque su trabajo es enseñar el
 * match del XML de ESE renglón. Aquí se elige la cuenta una vez.
 *
 * ── UNA PÓLIZA POR MOVIMIENTO, NO UNA SOLA ──
 * Lo que junta todo en una póliza ya existe («Póliza del remanente»). Éste deja
 * una por movimiento a propósito: el auxiliar de la 102 necesita un renglón por
 * movimiento del banco para que la conciliación del mes siguiente empate.
 *
 * ── LOS QUE YA TIENEN XML SE SALTAN ──
 * Un movimiento casado con un CFDI tiene que ir a la subcuenta de su proveedor
 * o cliente, con el UUID en la póliza. Mandarlo a una cuenta genérica tira ese
 * enlace sin avisar, y «Seleccionar todos» los arrastra sin que nadie los mire.
 * Salen apartados y con su casilla: visibles, pero fuera por omisión. */
function CuentaDirectaLote({ ctas, movs, mascara, busy, onCancelar, onContabilizar, onQuitarMov }: {
  ctas: any[]; movs: any[]; mascara: any; busy: boolean;
  onCancelar: () => void; onContabilizar: (cuentaId: string, ids: string[]) => void; onQuitarMov: (id: string) => void;
}) {
  const [cuenta, setCuenta] = useState('');
  const [incluirXml, setIncluirXml] = useState(false);

  const conXml = movs.filter((m) => !!m.cfdi_uuid);
  const aplicar = incluirXml ? movs : movs.filter((m) => !m.cfdi_uuid);
  const sumaDep = aplicar.reduce((a, m) => a + (Number(m.deposito) || 0), 0);
  const sumaRet = aplicar.reduce((a, m) => a + (Number(m.retiro) || 0), 0);
  const cta = ctas.find((c) => c.id === cuenta);

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-3 border-b flex items-center gap-2">
          <BookOpen size={18} className="text-slate-700" />
          <div>
            <h3 className="font-semibold text-gray-800">Cuenta directa · {aplicar.length} movimiento(s)</h3>
            <p className="text-xs text-gray-500">
              Todos contra la misma cuenta contable. Queda <b>una póliza por movimiento</b>, para que el
              auxiliar de la 102 siga llevando un renglón por cada uno.
            </p>
          </div>
          <span className="ml-auto text-right">
            <span className="block text-[11px] text-gray-500 uppercase tracking-wide">Suma</span>
            <span className="text-xl font-bold text-slate-700">{money(sumaDep + sumaRet)}</span>
          </span>
        </div>

        <div className="p-5 space-y-4">
          <div className="border rounded-lg overflow-hidden">
            <div className="px-3 py-1.5 bg-gray-50 text-xs text-gray-600 font-medium">
              Movimientos del banco que se van a contabilizar
            </div>
            <div className="max-h-56 overflow-y-auto divide-y">
              {movs.map((m) => {
                const fuera = !!m.cfdi_uuid && !incluirXml;
                return (
                  <div key={m.id} className={`flex items-center gap-2 px-3 py-1.5 text-xs ${fuera ? 'bg-amber-50/60 text-gray-400' : ''}`}>
                    <span className="text-gray-500 shrink-0 w-20">{aTextoMx(String(m.fecha || '').slice(0, 10))}</span>
                    <span className="flex-1 min-w-0 truncate">{m.concepto || 'Movimiento'}</span>
                    {m.cfdi_uuid && (
                      <span className="shrink-0 text-[10px] rounded px-1.5 py-0.5 bg-amber-100 text-amber-800"
                        title="Este movimiento ya está casado con un CFDI">
                        XML casado
                      </span>
                    )}
                    <span className="font-mono shrink-0">
                      {Number(m.deposito) > 0
                        ? <span className="text-emerald-700">+{money(Number(m.deposito))}</span>
                        : <span className="text-rose-700">−{money(Number(m.retiro))}</span>}
                    </span>
                    {movs.length > 1 && (
                      <button onClick={() => onQuitarMov(m.id)} title="Quitar de la selección"
                        className="text-gray-400 hover:text-rose-600 shrink-0">×</button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {conXml.length > 0 && (
            <label className="flex items-start gap-2 text-xs bg-amber-50 border border-amber-200 rounded p-2 cursor-pointer">
              <input type="checkbox" className="mt-0.5" checked={incluirXml} onChange={(e) => setIncluirXml(e.target.checked)} />
              <span className="text-amber-900">
                <b>{conXml.length}</b> de los seleccionados ya están casados con un CFDI y quedan <b>fuera</b>.
                Ésos deben ir a la subcuenta de su proveedor o cliente, con el UUID en la póliza; mandarlos a
                una cuenta genérica borra ese enlace. Marca aquí para incluirlos de todas formas.
              </span>
            </label>
          )}

          <div className="space-y-1">
            <div className="text-xs text-gray-600">Cuenta contra la que van</div>
            <SelCuenta ctas={ctas} value={cuenta} onChange={setCuenta} placeholder="— elegir la cuenta —" />
          </div>

          {/* Qué va a pasar, con las dos sumas por separado: un depósito y un
              retiro NO van del mismo lado, y aquí pueden venir mezclados. */}
          {cuenta && aplicar.length > 0 && (
            <div className="text-xs bg-slate-50 border rounded px-3 py-2 space-y-0.5 text-gray-700">
              <div className="font-medium text-gray-800">
                Contra {formatCuenta(cta?.codigo || '', mascara)} {cta?.nombre}
              </div>
              {sumaDep > 0 && <div>Depósitos: <b>{money(sumaDep)}</b> — cargo al banco / abono a esa cuenta.</div>}
              {sumaRet > 0 && <div>Retiros: <b>{money(sumaRet)}</b> — cargo a esa cuenta / abono al banco.</div>}
            </div>
          )}
        </div>

        <div className="px-5 py-3 border-t flex justify-end gap-2">
          <button onClick={onCancelar} disabled={busy}
            className="border rounded px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
          <button onClick={() => onContabilizar(cuenta, aplicar.map((m) => m.id))}
            disabled={busy || !cuenta || aplicar.length === 0}
            className="flex items-center gap-1 text-sm bg-slate-700 text-white rounded px-3 py-1.5 hover:opacity-90 disabled:opacity-50">
            <PlayCircle size={14} /> Contabilizar {aplicar.length} movimiento(s)
          </button>
        </div>
      </div>
    </div>
  );
}

/* ── Modal: UNA póliza, VARIAS facturas, VARIOS movimientos ──
 * El panel de facturas es EL MISMO que el de un solo movimiento (no hay dos
 * versiones del mismo asiento); lo único que cambia es que el importe contra el
 * que cuadra es la SUMA de lo seleccionado. Los movimientos se enseñan arriba
 * para que se vea exactamente qué se va a amarrar, y se pueden ir quitando sin
 * cerrar el modal: casi siempre sobra uno. */
function FacturasLote({ ctas, movs, sumaDep, sumaRet, busy, onCancelar, onContabilizar, onQuitarMov }: {
  ctas: any[]; movs: any[]; sumaDep: number; sumaRet: number; busy: boolean;
  onCancelar: () => void; onContabilizar: (payload: any) => void; onQuitarMov: (id: string) => void;
}) {
  const esCobro = sumaDep > 0;
  const monto = esCobro ? sumaDep : sumaRet;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-3 border-b flex items-center gap-2">
          <FileText size={18} className="text-indigo-600" />
          <div>
            <h3 className="font-semibold text-gray-800">
              {esCobro ? 'Cobrar a clientes' : 'Cancelar proveedores'} · una sola póliza
            </h3>
            <p className="text-xs text-gray-500">
              {movs.length} movimiento(s) del estado de cuenta contra <b>todas</b> las facturas que elijas
              {esCobro ? '' : ', con su IVA acreditable'}. El auxiliar lleva un renglón por movimiento, así
              que sigue cuadrando con el banco.
            </p>
          </div>
          <span className="ml-auto text-right">
            <span className="block text-[11px] text-gray-500 uppercase tracking-wide">
              {esCobro ? 'Depósitos' : 'Retiros'}
            </span>
            <span className="text-xl font-bold text-indigo-700">{money(monto)}</span>
          </span>
        </div>

        <div className="p-5 space-y-4">
          <div className="border rounded-lg overflow-hidden">
            <div className="px-3 py-1.5 bg-gray-50 text-xs text-gray-600 font-medium">
              Movimientos del banco en esta póliza
            </div>
            <div className="max-h-40 overflow-y-auto divide-y">
              {movs.map((m) => (
                <div key={m.id} className="flex items-center gap-2 px-3 py-1.5 text-xs">
                  <span className="text-gray-500 shrink-0 w-20">{aTextoMx(String(m.fecha || '').slice(0, 10))}</span>
                  <span className="flex-1 min-w-0 truncate">{m.concepto || 'Movimiento'}</span>
                  <span className="font-mono shrink-0">
                    {money(Number(esCobro ? m.deposito : m.retiro) || 0)}
                  </span>
                  {movs.length > 1 && (
                    <button onClick={() => onQuitarMov(m.id)} title="Quitar de la selección"
                      className="text-gray-400 hover:text-rose-600 shrink-0">×</button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {esCobro
            ? <ClientePorCobrar ctas={ctas} monto={monto} busy={busy} renglones={movs.length}
                onContabilizar={(p: any) => onContabilizar({ modo: 'cliente_facturas', ...p })} />
            : <ProveedorPasivo ctas={ctas} monto={monto} busy={busy} renglones={movs.length}
                onContabilizar={(p: any) => onContabilizar({ modo: 'proveedor_facturas', ...p })} />}
        </div>

        <div className="px-5 py-3 border-t flex justify-end">
          <button onClick={onCancelar} disabled={busy}
            className="border rounded px-3 py-1.5 text-sm hover:bg-gray-50 disabled:opacity-50">Cancelar</button>
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════ EL EDITOR DE LA PÓLIZA DEL BANCO ══════════════════════
 *
 * El renglón del banco lo pone el sistema y NO se toca: es el dinero que ya se
 * movió, por el importe exacto del estado de cuenta. Los demás los escribe
 * quien concilia, y la póliza sólo nace si CUADRA.
 *
 * Lo usan dos pantallas que piden lo mismo desde lados opuestos:
 *   · «Póliza del remanente» — MUCHOS movimientos en UNA póliza.
 *   · «Varias cuentas» del panel — UN movimiento repartido en VARIOS renglones.
 * Vive aparte para que no se separen: el día que el cuadre o el lado del banco
 * cambien, cambian en los dos a la vez.
 */
function EditorPolizaBanco({
  ctas, sumaDep, sumaRet, esTarjeta = false,
  etiquetaDep, etiquetaRet,
  fechaInicial = '', conceptoInicial = '',
  textoBoton = 'Crear la póliza', busy, compacto = false, onCrear,
}: {
  ctas: any[];
  sumaDep: number;
  sumaRet: number;
  esTarjeta?: boolean;
  etiquetaDep?: string;
  etiquetaRet?: string;
  fechaInicial?: string;
  conceptoInicial?: string;
  textoBoton?: string;
  busy: boolean;
  compacto?: boolean;
  onCrear: (
    contrapartidas: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>,
    opts: { fecha?: string; concepto?: string },
  ) => void;
}) {
  /* En el banco (activo) el depósito CARGA y el retiro ABONA. En una tarjeta
   * (pasivo) es al revés: la compra abona el adeudo y el pago lo carga. */
  const bancoCargo = esTarjeta ? sumaRet : sumaDep;
  const bancoAbono = esTarjeta ? sumaDep : sumaRet;
  const neto = Math.round((bancoCargo - bancoAbono) * 100) / 100;

  /* El renglón que se propone lleva el neto del OTRO lado: es lo que haría
   * cuadrar la póliza de un solo golpe si todo fuera a una cuenta. */
  const [filas, setFilas] = useState<Array<{ accountId: string; importe: string; lado: 'cargo' | 'abono'; concepto: string }>>(
    [{ accountId: '', importe: Math.abs(neto).toFixed(2), lado: neto >= 0 ? 'abono' : 'cargo', concepto: '' }]);
  const [concepto, setConcepto] = useState(conceptoInicial);
  const [fecha, setFecha] = useState(fechaInicial);

  const num = (t: string) => Math.round((Number(String(t).replace(/[$,\s]/g, '')) || 0) * 100) / 100;
  const cargoFilas = filas.reduce((a, f) => a + (f.lado === 'cargo' ? num(f.importe) : 0), 0);
  const abonoFilas = filas.reduce((a, f) => a + (f.lado === 'abono' ? num(f.importe) : 0), 0);
  const totCargo = Math.round((bancoCargo + cargoFilas) * 100) / 100;
  const totAbono = Math.round((bancoAbono + abonoFilas) * 100) / 100;
  const dif = Math.round((totCargo - totAbono) * 100) / 100;
  const cuadra = Math.abs(dif) < 0.005;
  const completas = filas.filter((f) => f.accountId && num(f.importe) > 0);
  const puede = cuadra && completas.length === filas.length && filas.length > 0 && !busy;

  const setFila = (i: number, cambio: Partial<typeof filas[0]>) =>
    setFilas((fs) => fs.map((f, k) => (k === i ? { ...f, ...cambio } : f)));

  const pad = compacto ? 'px-2 py-1' : 'px-3 py-2';
  const anchoImporte = compacto ? 'w-24' : 'w-32';

  return (
    <div className={compacto ? 'space-y-2' : 'space-y-4'}>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs text-gray-600">
          <span className="block mb-1">Fecha de la póliza</span>
          <CampoFecha value={fecha} onChange={setFecha} className="w-40" />
        </label>
        <label className="text-xs text-gray-600 flex-1 min-w-[12rem]">
          <span className="block mb-1">Concepto</span>
          <input value={concepto} onChange={(e) => setConcepto(e.target.value)}
            className="border rounded px-2 py-1.5 text-sm w-full" />
        </label>
        {/* El tipo no se elige: una póliza armada a mano contra el banco es de
            DIARIO, y decirlo evita que alguien la busque en Ingresos o Egresos. */}
        <span className="text-[11px] text-gray-500 pb-2">Tipo: <b>Diario</b></span>
      </div>

      <div className="border rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-gray-50 text-gray-600 text-xs">
            <tr>
              <th className={`${pad} text-left`}>Cuenta</th>
              <th className={`${pad} text-left w-24`}>Lado</th>
              <th className={`${pad} text-right ${compacto ? 'w-28' : 'w-36'}`}>Cargo</th>
              <th className={`${pad} text-right ${compacto ? 'w-28' : 'w-36'}`}>Abono</th>
              <th className="px-2 py-2 w-8"></th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {/* El banco: fijo, no editable. Es el dinero que ya se movió. */}
            {bancoCargo > 0 && (
              <tr className="bg-sky-50/60">
                <td className={`${pad} font-medium text-sky-900`}>{etiquetaDep || 'Banco (102)'}</td>
                <td className={`${pad} text-xs text-gray-500`}>fijo</td>
                <td className={`${pad} text-right font-semibold text-sky-800`}>{money(bancoCargo)}</td>
                <td className={pad}></td>
                <td></td>
              </tr>
            )}
            {bancoAbono > 0 && (
              <tr className="bg-sky-50/60">
                <td className={`${pad} font-medium text-sky-900`}>{etiquetaRet || 'Banco (102)'}</td>
                <td className={`${pad} text-xs text-gray-500`}>fijo</td>
                <td className={pad}></td>
                <td className={`${pad} text-right font-semibold text-sky-800`}>{money(bancoAbono)}</td>
                <td></td>
              </tr>
            )}
            {filas.map((f, i) => (
              <tr key={i}>
                <td className={pad}>
                  <SelCuenta ctas={ctas} value={f.accountId}
                    onChange={(id) => setFila(i, { accountId: id })} />
                </td>
                <td className={pad}>
                  <select value={f.lado} onChange={(e) => setFila(i, { lado: e.target.value as 'cargo' | 'abono' })}
                    className="border rounded px-1.5 py-1 text-xs w-full">
                    <option value="cargo">Cargo</option>
                    <option value="abono">Abono</option>
                  </select>
                </td>
                <td className={`${pad} text-right`}>
                  {f.lado === 'cargo' ? (
                    <input value={f.importe} onChange={(e) => setFila(i, { importe: e.target.value })}
                      className={`border rounded px-2 py-1 text-sm ${anchoImporte} text-right`} />
                  ) : <span className="text-gray-300">—</span>}
                </td>
                <td className={`${pad} text-right`}>
                  {f.lado === 'abono' ? (
                    <input value={f.importe} onChange={(e) => setFila(i, { importe: e.target.value })}
                      className={`border rounded px-2 py-1 text-sm ${anchoImporte} text-right`} />
                  ) : <span className="text-gray-300">—</span>}
                </td>
                <td className="px-2 py-2">
                  {filas.length > 1 && (
                    <button onClick={() => setFilas((fs) => fs.filter((_, k) => k !== i))}
                      className="text-gray-400 hover:text-rose-600" title="Quitar este renglón">×</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          <tfoot className="bg-gray-50 text-sm">
            <tr>
              <td className={`${pad} text-right text-xs text-gray-500`} colSpan={2}>Sumas</td>
              <td className={`${pad} text-right font-semibold`}>{money(totCargo)}</td>
              <td className={`${pad} text-right font-semibold`}>{money(totAbono)}</td>
              <td></td>
            </tr>
          </tfoot>
        </table>
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <button
          onClick={() => setFilas((fs) => [...fs, {
            accountId: '', importe: Math.abs(dif).toFixed(2),
            lado: dif > 0 ? 'abono' : 'cargo', concepto: '',
          }])}
          className="text-xs border rounded px-2 py-1 hover:bg-gray-50 text-gray-700">
          + Agregar renglón
        </button>
        {/* El cuadre, con su cifra: es lo único que decide si la póliza nace. */}
        {cuadra ? (
          <span className="text-sm font-medium text-emerald-700">✓ La póliza cuadra</span>
        ) : (
          <span className="text-sm font-medium text-amber-700">
            Faltan {money(Math.abs(dif))} por cuadrar
            {dif > 0 ? ' (de abono)' : ' (de cargo)'}
          </span>
        )}
        <button
          disabled={!puede}
          onClick={() => onCrear(
            filas.map((f) => ({
              accountId: f.accountId,
              cargo: f.lado === 'cargo' ? num(f.importe) : 0,
              abono: f.lado === 'abono' ? num(f.importe) : 0,
              concepto: f.concepto || concepto,
            })),
            { fecha: fecha || undefined, concepto },
          )}
          className="ml-auto flex items-center gap-1 bg-sky-700 text-white rounded px-4 py-1.5 text-sm hover:opacity-90 disabled:opacity-50">
          <PlayCircle size={14} /> {busy ? 'Creando…' : textoBoton}
        </button>
      </div>
    </div>
  );
}

function PolizaRemanente({ ctas, movs, sumaDep, sumaRet, busy, onCancelar, onCrear }: {
  ctas: any[]; movs: any[]; sumaDep: number; sumaRet: number; busy: boolean;
  onCancelar: () => void;
  onCrear: (
    contrapartidas: Array<{ accountId: string; cargo?: number; abono?: number; concepto?: string }>,
    opts: { fecha?: string; concepto?: string },
  ) => void;
}) {
  const neto = Math.round((sumaDep - sumaRet) * 100) / 100;
  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[92vh] overflow-y-auto">
        <div className="px-5 py-3 border-b flex items-center gap-2">
          <BookPlus size={18} className="text-sky-600" />
          <div>
            <h3 className="font-semibold text-gray-800">Póliza del remanente</h3>
            <p className="text-xs text-gray-500">
              {movs.length} movimiento(s) del estado de cuenta en una sola póliza
            </p>
          </div>
          <span className="ml-auto text-right">
            <span className="block text-[11px] text-gray-500 uppercase tracking-wide">Importe</span>
            <span className="text-xl font-bold text-sky-700">{money(Math.abs(neto))}</span>
          </span>
        </div>

        <div className="p-5">
          <EditorPolizaBanco
            ctas={ctas} sumaDep={sumaDep} sumaRet={sumaRet} busy={busy}
            conceptoInicial="Remanente del estado de cuenta"
            fechaInicial={movs.length ? String(movs[movs.length - 1].fecha || '').slice(0, 10) : ''}
            etiquetaDep={`Banco (102) · ${movs.filter((m) => Number(m.deposito) > 0).length} depósito(s)`}
            etiquetaRet={`Banco (102) · ${movs.filter((m) => Number(m.retiro) > 0).length} retiro(s)`}
            onCrear={onCrear} />
        </div>

        <div className="px-5 py-3 border-t bg-gray-50 flex justify-end gap-2">
          <button onClick={onCancelar} className="border rounded px-3 py-1.5 text-sm hover:bg-white">Cancelar</button>
        </div>
      </div>
    </div>
  );
}

function PreviaCotejo({ movs, lineas, sumaBanco, sumaLibro, diferencia, busy,
  onCancelar, onAceptar, onQuitarMov, onQuitarLinea }: {
  movs: any[]; lineas: any[];
  sumaBanco: number; sumaLibro: number; diferencia: number;
  busy: boolean; onCancelar: () => void; onAceptar: () => void;
  /* Sacar un renglón de la conciliación SIN salir de aquí. Es lo que se hace
   * con lo que sobra: se deja fuera, se concilia el resto, y lo apartado queda
   * marcado en la lista para contabilizarlo aparte (comisión, su IVA, el cargo
   * suelto del banco). Las sumas de abajo se recalculan solas. */
  onQuitarMov: (id: string) => void; onQuitarLinea: (id: string) => void;
}) {
  const cuadra = Math.abs(diferencia) <= 0.01;
  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-xl shadow-2xl w-full max-w-4xl max-h-[90vh] flex flex-col">
        <div className="px-5 py-4 border-b">
          <h2 className="font-bold text-lg flex items-center gap-2">
            <Link2 size={18} className="text-emerald-600" /> Revisa antes de conciliar
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            Se van a amarrar estos movimientos entre sí. Las pólizas no cambian: sólo quedan conciliadas.
          </p>
        </div>

        <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 overflow-y-auto">
          <div className="border rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-gray-50 border-b text-xs font-semibold text-gray-600">
              Estado de cuenta · {movs.length} movimiento(s)
            </div>
            <div className="max-h-60 overflow-y-auto divide-y">
              {movs.map((m) => (
                <div key={m.id} className="px-3 py-1.5 flex items-center gap-2 text-xs">
                  <span className="text-gray-500 whitespace-nowrap">{aTextoMx(String(m.fecha).slice(0, 10))}</span>
                  <span className="truncate flex-1" title={m.concepto}>{m.concepto}</span>
                  <span className="font-medium tabular-nums whitespace-nowrap">
                    {money(Number(m.deposito) > 0 ? m.deposito : m.retiro)}
                  </span>
                  <button onClick={() => onQuitarMov(m.id)} title="Dejarlo fuera de esta conciliación"
                    className="text-gray-300 hover:text-rose-600 shrink-0">×</button>
                </div>
              ))}
            </div>
            <div className="px-3 py-2 border-t bg-gray-50 flex justify-between text-sm font-semibold">
              <span>Suma</span><span className="tabular-nums">{money(sumaBanco)}</span>
            </div>
          </div>

          <div className="border rounded-lg overflow-hidden">
            <div className="px-3 py-2 bg-gray-50 border-b text-xs font-semibold text-gray-600">
              Auxiliar de la 102 · {lineas.length} movimiento(s)
            </div>
            <div className="max-h-60 overflow-y-auto divide-y">
              {lineas.map((l) => (
                <div key={l.id} className="px-3 py-1.5 flex items-center gap-2 text-xs">
                  <span className="text-gray-500 whitespace-nowrap">{aTextoMx(l.fecha)}</span>
                  <span className="text-gray-400">#{l.folio}</span>
                  <span className="truncate flex-1" title={l.concepto || l.poliza_concepto}>{l.concepto || l.poliza_concepto}</span>
                  <span className="font-medium tabular-nums whitespace-nowrap">
                    {money(Number(l.cargo) > 0 ? l.cargo : l.abono)}
                  </span>
                  <button onClick={() => onQuitarLinea(l.id)} title="Dejarla fuera de esta conciliación"
                    className="text-gray-300 hover:text-rose-600 shrink-0">×</button>
                </div>
              ))}
            </div>
            <div className="px-3 py-2 border-t bg-gray-50 flex justify-between text-sm font-semibold">
              <span>Suma</span><span className="tabular-nums">{money(sumaLibro)}</span>
            </div>
          </div>
        </div>

        <div className={`mx-5 mb-4 rounded-lg px-4 py-3 text-sm border ${
          cuadra ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                 : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          {cuadra ? (
            <span><b>Cuadra.</b> {money(sumaBanco)} del banco contra {money(sumaLibro)} del auxiliar.</span>
          ) : (
            <span>
              <b>Diferencia de {money(Math.abs(diferencia))}</b> — {money(sumaBanco)} del banco contra{' '}
              {money(sumaLibro)} del auxiliar.{' '}
              {diferencia > 0
                ? 'Sobra banco: hay movimientos bancarios sin su contraparte en el auxiliar.'
                : 'Sobra auxiliar: hay pólizas sin su contraparte en el banco.'}
              <br />
              Saca con la <b>×</b> lo que sobre y concilia el resto: lo que dejes fuera se queda sin
              conciliar en la lista, y ahí lo buscas con el filtro para contabilizarlo aparte —comisión,
              su IVA, el cargo suelto del banco—. También puedes conciliar así, con la diferencia: va a
              salir en el reporte de saldos ajustados.
            </span>
          )}
        </div>

        <div className="px-5 py-4 border-t flex justify-end gap-3">
          <button onClick={onCancelar} className="px-4 py-2 text-gray-600 hover:bg-gray-100 rounded-lg">
            Cancelar
          </button>
          <button onClick={onAceptar} disabled={busy}
            className="flex items-center gap-1.5 px-5 py-2 bg-emerald-600 text-white rounded-lg hover:opacity-90 disabled:opacity-50">
            <Check size={16} /> {busy ? 'Conciliando…' : 'Aceptar y conciliar'}
          </button>
        </div>
      </div>
    </div>
  );
}
