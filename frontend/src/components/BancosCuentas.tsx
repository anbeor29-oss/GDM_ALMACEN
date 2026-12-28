/**
 * BancosCuentas — las cuentas de la empresa, su saldo y el control mes a mes.
 *
 * ── EL SALDO QUE SE MUESTRA ES "AL CORTE" ──
 * Es el saldo final del último estado de cuenta procesado. NO es el saldo de
 * hoy, y la pantalla lo dice en cada tarjeta con el mes al que corresponde: un
 * saldo de hace cuatro meses, presentado sin fecha, se lee como si fuera de hoy
 * y se programan pagos contra dinero que ya no está.
 *
 * ── POR QUÉ EL CONTROL ES MES A MES ──
 * Un estado de cuenta es un documento cerrado: saldo inicial, movimientos y
 * saldo final, y las tres cifras cuadran entre sí. Ese cuadre es lo único que
 * permite afirmar que lo extraído está completo, y por eso los movimientos
 * siempre cuelgan de su estado.
 */
import { confirmar } from '@/utils/avisos';
import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Landmark, Plus, Upload, Trash2, ChevronRight, AlertTriangle,
  CheckCircle2, FileText, X,
} from 'lucide-react';
import api from '@/services/api';
import { aniosContables } from '@/utils/anios';
import { SelectorCuentaId } from '@/components/SelectorCuenta';
import { CampoFecha } from '@/components/CampoFecha';
import { fechaMx } from '@/utils/fecha';
import { useCapacidades, CAP } from '@/utils/capacidades';
import { BancosAnio } from '@/components/BancosAnio';

const money = (n: any) =>
  Number(n ?? 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

export function BancosCuentas() {
  const qc = useQueryClient();
  const { puede } = useCapacidades();
  const puedeEditar = puede(CAP.pagar);

  const [alta, setAlta] = useState(false);
  /* La carga lleva el mes y el año ya puestos cuando se entra desde una casilla
   * de la rejilla: es el dato que se acaba de señalar, y volver a pedirlo es
   * donde se carga julio encima de agosto. */
  const [cargando, setCargando] = useState<{ cuenta: any; mes?: number; anio?: number } | null>(null);
  const [elegida, setElegida] = useState<string | null>(null);
  const [error, setError] = useState('');

  const q = useQuery({ queryKey: ['bancos-cuentas'], queryFn: () => api.getCuentasBancarias() });
  const cuentas: any[] = q.data?.data?.cuentas || [];

  // Cuentas de movimiento del catálogo, para ligar cada banco a su cuenta contable
  // aquí mismo (antes sólo se podía en Conciliación, y un banco sin ligar no se
  // podía contabilizar ni usar para pagos).
  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const ctasMov: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);

  const refrescar = () => qc.invalidateQueries({ queryKey: ['bancos-cuentas'] });
  const elegidaObj = cuentas.find((c: any) => c.id === elegida);

  const ligarCuenta = async (bancoId: string, cuentaId: string) => {
    try { await api.actualizarCuentaBancaria(bancoId, { cuentaContableId: cuentaId || null }); refrescar(); }
    catch (e: any) { setError(e?.response?.data?.message || 'No se pudo ligar la cuenta contable.'); }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-gray-800 flex items-center gap-2">
            <Landmark size={18} className="text-emerald-600" /> Cuentas bancarias
          </h2>
          <p className="text-xs text-gray-500 mt-0.5">
            El saldo es <b>al corte</b> del último estado de cuenta cargado, no el de hoy.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={() => api.descargarBancosSoportados().catch(() => {})}
            title="PDF con los bancos que ya procesamos y los pendientes"
            className="flex items-center gap-2 border border-gray-300 text-gray-700 px-3 py-2 rounded-lg hover:bg-gray-50 text-sm">
            <FileText size={15} /> Cobertura de bancos
          </button>
          {puedeEditar && (
            <button onClick={() => setAlta(true)}
              className="flex items-center gap-2 bg-emerald-600 text-white px-4 py-2 rounded-lg hover:bg-emerald-700 text-sm">
              <Plus size={16} /> Nueva cuenta
            </button>
          )}
        </div>
      </div>

      {error && (
        <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">
          {error}
        </p>
      )}

      {q.isLoading && <p className="text-sm text-gray-500">Cargando…</p>}

      {!q.isLoading && cuentas.length === 0 && (
        <div className="bg-white rounded-lg shadow border p-8 text-center">
          <Landmark size={36} className="mx-auto text-gray-300 mb-3" />
          <p className="text-gray-600">Todavía no hay cuentas dadas de alta.</p>
          <p className="text-sm text-gray-500 mt-1">
            Da de alta la primera con su <b>saldo de partida</b>: sin él, el primer estado
            de cuenta no tiene contra qué cuadrar.
          </p>
        </div>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {cuentas.map((c) => (
          <div key={c.id} className={`bg-white rounded-lg shadow border p-4 ${
            elegida === c.id ? 'ring-2 ring-emerald-400' : ''
          }`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="font-semibold text-gray-900 truncate flex items-center gap-2">
                  {c.alias}
                  {c.tipo === 'TARJETA_CREDITO' && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 uppercase tracking-wide">Tarjeta</span>
                  )}
                  {c.tipo === 'INVERSION' && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-sky-100 text-sky-700 uppercase tracking-wide">Inversión</span>
                  )}
                </p>
                <p className="text-xs text-gray-500">
                  {c.banco_nombre}
                  {c.clabe ? ` · CLABE ${c.clabe}` : ''}
                  {c.moneda !== 'MXN' ? ` · ${c.moneda}` : ''}
                </p>
              </div>
              {puedeEditar && (
                <button
                  onClick={async () => {
                    if (!await confirmar(`¿Quitar la cuenta "${c.alias}"?\n\nSus estados de cuenta y movimientos se van con ella.`)) return;
                    try { await api.borrarCuentaBancaria(c.id); refrescar(); }
                    catch (e: any) { setError(e?.response?.data?.message || 'No se pudo quitar'); }
                  }}
                  className="text-gray-400 hover:text-rose-600 shrink-0" title="Quitar cuenta">
                  <Trash2 size={15} />
                </button>
              )}
            </div>

            <div className="mt-3">
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">
                {c.tipo === 'TARJETA_CREDITO' ? 'Adeudo al corte' : 'Saldo al corte'}
              </p>
              <p className={`text-2xl font-bold tabular-nums ${c.tipo === 'TARJETA_CREDITO' && Number(c.saldo_al_corte) > 0 ? 'text-rose-700' : 'text-gray-900'}`}>
                {money(c.saldo_al_corte)}
              </p>
              {/* De cuándo es ese saldo. Sin esta línea, uno de hace cuatro
                  meses se lee como si fuera de hoy. */}
              <p className={`text-xs mt-0.5 ${c.corte ? 'text-gray-500' : 'text-amber-700'}`}>
                {c.corte
                  ? `Al cierre de ${c.corte} · ${c.estados_cargados} mes(es) cargado(s)`
                  : 'Sin estados de cuenta: es el saldo de partida que se capturó'}
              </p>
              {c.corte && c.ultimo_cuadra === false && (
                <p className="text-xs text-rose-700 mt-1 flex items-start gap-1">
                  <AlertTriangle size={12} className="mt-0.5 shrink-0" />
                  El último estado <b>no cuadró</b>: este saldo no es confiable hasta revisarlo.
                </p>
              )}
              {c.corte && c.ultimo_advertencias > 0 && (
                <p className="text-xs text-amber-700 mt-1">
                  {c.ultimo_advertencias} movimiento(s) con advertencia en el último mes.
                </p>
              )}
            </div>

            {/* Cuenta contable: ligar el banco a su cuenta del catálogo aquí mismo.
                Sin ella no se puede contabilizar ni usar el banco para pagos. */}
            <div className="mt-3 pt-3 border-t">
              <p className="text-[11px] text-gray-500 uppercase tracking-wide">
                {c.tipo === 'TARJETA_CREDITO' ? 'Cuenta de pasivo (201/205-xx)'
                  : c.tipo === 'INVERSION' ? 'Cuenta contable de la inversión' : 'Cuenta contable (102-xx)'}
              </p>
              {puedeEditar ? (
                <SelectorCuentaId cuentas={ctasMov} value={c.cuenta_contable_id || null}
                  placeholder="— sin ligar: elige su cuenta —"
                  onChange={(id) => ligarCuenta(c.id, id || '')} />
              ) : (
                <p className="text-sm font-mono mt-0.5">{c.cuenta_contable_codigo || 'sin ligar'}</p>
              )}
            </div>

            <div className="flex items-center gap-3 mt-3 pt-3 border-t">
              {puedeEditar && (
                <button onClick={() => setCargando({ cuenta: c })}
                  className="text-sm text-emerald-700 hover:underline flex items-center gap-1.5">
                  <Upload size={14} /> Cargar estado de cuenta
                </button>
              )}
              <button onClick={() => setElegida(elegida === c.id ? null : c.id)}
                className="text-sm text-primary hover:underline flex items-center gap-1 ml-auto">
                {elegida === c.id ? 'Ocultar los meses' : 'Ver los meses'}
                <ChevronRight size={14}
                  className={elegida === c.id ? 'rotate-90 transition-transform' : 'transition-transform'} />
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* ── Los doce meses de la cuenta elegida ──
          Aquí es donde se carga el PDF de cada mes y donde se concilia: una
          rejilla de doce muestra LO QUE FALTA, que es lo que una lista esconde.
          El hueco de un mes descuadra todos los saldos posteriores, y cada uno
          por separado se ve perfecto. */}
      {elegidaObj && (
        <div className="bg-white rounded-lg shadow border p-4">
          <div className="flex items-baseline justify-between mb-3">
            <h3 className="font-semibold text-gray-800">
              {elegidaObj.alias}
              <span className="ml-2 text-xs font-normal text-gray-500">
                {elegidaObj.banco_nombre}
              </span>
            </h3>
            <p className="text-xs text-gray-500">
              Carga el PDF de cada mes en su casilla
            </p>
          </div>
          <BancosAnio
            cuenta={elegidaObj}
            onCargar={(mes, anio) => setCargando({ cuenta: elegidaObj, mes, anio })}
          />
        </div>
      )}

      {alta && (
        <ModalCuenta onCerrar={() => setAlta(false)}
          onListo={() => { setAlta(false); refrescar(); }} />
      )}
      {cargando && (
        <ModalCargarEstado
          cuenta={cargando.cuenta}
          mesInicial={cargando.mes}
          anioInicial={cargando.anio}
          onCerrar={() => setCargando(null)}
          onListo={() => { setCargando(null); refrescar(); }}
        />
      )}
    </div>
  );
}

/* ═══════════ ALTA DE CUENTA ═══════════ */

function ModalCuenta({ onCerrar, onListo }: any) {
  const [f, setF] = useState({
    bancoClave: '', bancoNombre: '', alias: '', numeroCuenta: '', clabe: '',
    moneda: 'MXN', saldoInicial: '', saldoInicialFecha: '', cuentaContableId: '',
    tipo: 'CHEQUES', cuentaGastosId: '',
  });
  const esTarjeta = f.tipo === 'TARJETA_CREDITO';
  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const ctas: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);

  /* Los bancos del catálogo SPEI, con su clave de 3 dígitos. Tecleados a mano
   * nacen "Bancrea", "BANCREA" y "Banco Bancrea" como tres bancos distintos —y
   * la clave, que es lo que de verdad importa, no se captura nunca. */
  const bancosQ = useQuery({
    queryKey: ['catalogo-bancos'],
    queryFn: () => api.getCatalogoBancos(),
    staleTime: 24 * 60 * 60 * 1000,
  });
  const bancos: any[] = bancosQ.data?.data?.bancos || [];
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const guardar = async () => {
    setBusy(true); setError('');
    try {
      await api.crearCuentaBancaria({
        ...f,
        saldoInicial: f.saldoInicial === '' ? 0 : Number(f.saldoInicial),
        saldoInicialFecha: f.saldoInicialFecha || undefined,
      });
      onListo();
    } catch (e: any) {
      setError(e?.response?.data?.message || 'No se pudo dar de alta');
    } finally { setBusy(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg">
        <div className="flex items-center justify-between p-5 border-b">
          <h3 className="font-bold text-gray-900">
            {esTarjeta ? 'Nueva tarjeta de crédito' : f.tipo === 'INVERSION' ? 'Nueva cuenta de inversión' : 'Nueva cuenta bancaria'}
          </h3>
          <button onClick={onCerrar} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-3">
          {error && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{error}</p>}

          {/* Cheques (activo) o tarjeta de crédito (pasivo): cambia cómo cuadra el
              estado y contra qué cuenta se concilia. */}
          <div className="flex gap-2">
            {[['CHEQUES', 'Cuenta de cheques'], ['INVERSION', 'Inversión'], ['TARJETA_CREDITO', 'Tarjeta de crédito']].map(([v, lbl]) => (
              <button key={v} type="button" onClick={() => setF({ ...f, tipo: v })}
                className={`flex-1 px-3 py-2 rounded-lg text-sm border ${f.tipo === v ? 'border-emerald-500 bg-emerald-50 text-emerald-800 font-medium' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}>
                {lbl}
              </button>
            ))}
          </div>
          {f.tipo === 'INVERSION' && (
            <p className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded px-3 py-2">
              Para el banco que trae la inversión en el mismo estado de cuenta que la chequera
              (Revolut «Rendimientos Diarios»): al subir aquí ese PDF se cargan los rendimientos
              diarios y las aportaciones, y la chequera se sube a su propia cuenta de cheques.
            </p>
          )}

          <label className="block">
            <span className="text-xs text-gray-600">Cómo la llaman *</span>
            <input value={f.alias} onChange={(e) => setF({ ...f, alias: e.target.value })}
              placeholder={esTarjeta ? 'Banorte Oro · Plata · Stori' : 'Bancrea principal · nómina · dólares'} className="input w-full" />
            <span className="text-[11px] text-gray-500">
              Es lo que se lee en la pantalla: el número de cuenta no distingue nada de un vistazo.
            </span>
          </label>

          <div className="grid grid-cols-2 gap-3">
            {esTarjeta ? (
              <label className="block">
                <span className="text-xs text-gray-600">Emisor / banco *</span>
                <input value={f.bancoNombre} onChange={(e) => setF({ ...f, bancoNombre: e.target.value })}
                  placeholder="Banorte · Banco Plata · Stori" className="input w-full" />
              </label>
            ) : (
              <label className="block">
                <span className="text-xs text-gray-600">Banco *</span>
                <select
                  value={f.bancoClave}
                  onChange={(e) => {
                    const b = bancos.find((x: any) => x.code === e.target.value);
                    /* Se guardan los dos: la clave para cuadrar contra la CLABE,
                       y el nombre para leerlo en pantalla. */
                    setF({ ...f, bancoClave: e.target.value, bancoNombre: b?.name || '' });
                  }}
                  className="input w-full">
                  <option value="">— Elige el banco —</option>
                  {bancos.map((b: any) => (
                    <option key={b.code} value={b.code}>{b.code} · {b.name}</option>
                  ))}
                </select>
              </label>
            )}
            <label className="block">
              <span className="text-xs text-gray-600">Moneda</span>
              <select value={f.moneda} onChange={(e) => setF({ ...f, moneda: e.target.value })}
                className="input w-full">
                <option value="MXN">MXN</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-xs text-gray-600">Número de cuenta</span>
              <input value={f.numeroCuenta} onChange={(e) => setF({ ...f, numeroCuenta: e.target.value })}
                className="input w-full font-mono" />
            </label>
            <label className="block">
              <span className="text-xs text-gray-600">CLABE (18 dígitos)</span>
              <input value={f.clabe}
                onChange={(e) => setF({ ...f, clabe: e.target.value.replace(/\D/g, '') })}
                maxLength={18} className="input w-full font-mono" />
              {/* Los tres primeros dígitos de la CLABE SON la clave del banco.
                  Si no cuadran, uno de los dos está mal capturado — y el que se
                  entera es el dinero: la transferencia rebota, o sale a la
                  institución equivocada. Se avisa aquí, no al guardar. */}
              {f.clabe.length >= 3 && f.bancoClave && f.clabe.slice(0, 3) !== f.bancoClave && (
                <span className="block text-[11px] text-rose-700 mt-1">
                  La CLABE empieza con {f.clabe.slice(0, 3)}
                  {bancos.find((b: any) => b.code === f.clabe.slice(0, 3))
                    ? ` (${bancos.find((b: any) => b.code === f.clabe.slice(0, 3)).name})`
                    : ''}
                  , no con {f.bancoClave}. Uno de los dos está mal.
                </span>
              )}
            </label>
          </div>

          {/* Cuenta contable: el banco (102-xx, activo) o la tarjeta (201/205-xx,
              pasivo). Con ella, la conciliación contabiliza/coteja cada movimiento. */}
          <label className="block">
            <span className="text-xs text-gray-600">
              {esTarjeta ? 'Cuenta de PASIVO de la tarjeta (201/205-xx)'
                : f.tipo === 'INVERSION' ? 'Cuenta contable de la inversión' : 'Cuenta contable (102-xx)'}
            </span>
            <select value={f.cuentaContableId} onChange={(e) => setF({ ...f, cuentaContableId: e.target.value })}
              className="input w-full">
              <option value="">{esTarjeta ? '— recomendado: la cuenta del adeudo de la tarjeta —' : '— opcional, para la conciliación contable —'}</option>
              {ctas.map((c: any) => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}
            </select>
          </label>

          {esTarjeta && (
            <label className="block">
              <span className="text-xs text-gray-600">Cuenta de gastos por defecto (cargos sin CFDI)</span>
              <select value={f.cuentaGastosId} onChange={(e) => setF({ ...f, cuentaGastosId: e.target.value })}
                className="input w-full">
                <option value="">— opcional; se puede elegir por movimiento —</option>
                {ctas.map((c: any) => <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>)}
              </select>
              <span className="text-[11px] text-gray-500">
                Las compras que no traen CFDI (suscripciones, cargos chicos) van aquí al contabilizar.
              </span>
            </label>
          )}

          {/* El punto de partida: sin él, el primer estado no tiene contra qué
              cuadrar y todos los saldos salen desfasados. */}
          <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 space-y-2">
            <p className="text-xs font-medium text-emerald-900">Punto de partida</p>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-xs text-emerald-900">{esTarjeta ? 'Adeudo inicial' : 'Saldo inicial'}</span>
                <input type="number" step="0.01" value={f.saldoInicial}
                  onChange={(e) => setF({ ...f, saldoInicial: e.target.value })}
                  className="input w-full text-right" placeholder="0.00" />
              </label>
              <label className="block">
                <span className="text-xs text-emerald-900">A esta fecha</span>
                <CampoFecha value={f.saldoInicialFecha}
                  onChange={(v) => setF({ ...f, saldoInicialFecha: v })} />
              </label>
            </div>
            <p className="text-[11px] text-emerald-800">
              {esTarjeta
                ? 'El ADEUDO con el que arranca el control (lo que se debe de la tarjeta). Después ya no se puede cambiar si hay estados cargados.'
                : 'El saldo con el que arranca el control. Después ya no se puede cambiar si hay estados cargados: movería todos los saldos calculados.'}
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 p-5 border-t bg-gray-50">
          <button onClick={onCerrar} className="px-4 py-2 text-sm text-gray-600 hover:bg-white rounded-lg">
            Cancelar
          </button>
          <button onClick={guardar}
            disabled={busy || !f.alias.trim() || (esTarjeta ? !f.bancoNombre.trim() : !f.bancoClave)}
            className="px-4 py-2 text-sm bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50">
            {busy ? 'Guardando…' : 'Dar de alta'}
          </button>
        </div>
      </div>
    </div>
  );
}

/* ═══════════ CARGAR ESTADO DE CUENTA ═══════════ */

function ModalCargarEstado({ cuenta, mesInicial, anioInicial, onCerrar, onListo }: any) {
  const hoy = new Date();
  /* Si se entró desde una casilla, el mes ya está señalado: volver a pedirlo
   * es donde se carga julio encima de agosto. */
  const [anio, setAnio] = useState(anioInicial || hoy.getFullYear());
  const [mes, setMes] = useState(mesInicial || hoy.getMonth() + 1);
  const [texto, setTexto] = useState('');
  const [archivo, setArchivo] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  /* El PDF venía escaneado: hay que ofrecer el OCR AQUÍ, que es donde está la
   * persona. Mandarla a encender una variable en el panel del servidor es el
   * error de ERRORES #107 —el interruptor que sólo alcanza quien no está
   * mirando—. `ocrIntentado` evita ofrecer el mismo botón dos veces cuando ya
   * se intentó y aun así no salió texto. */
  const [escaneado, setEscaneado] = useState(false);
  const [ocrIntentado, setOcrIntentado] = useState(false);
  /* El PDF venía CIFRADO. Es el caso de Banorte, y es el que vale la pena
   * atender antes que el OCR: con la clave, el texto sale exacto. */
  const [requiereClave, setRequiereClave] = useState(false);
  const [clavePdf, setClavePdf] = useState('');
  const [resultado, setResultado] = useState<any>(null);

  const procesar = async (conOcr = false) => {
    setBusy(true); setError(''); setResultado(null);
    if (!conOcr) { setEscaneado(false); setOcrIntentado(false); }
    try {
      const r = await api.cargarEstadoDeCuenta({
        cuentaId: cuenta.id, anio, mes,
        texto: archivo ? undefined : texto,
        archivo: archivo || undefined,
        ocr: conOcr,
        clavePdf: clavePdf || undefined,
      });
      setResultado(r.data);
      setEscaneado(false);
      setRequiereClave(false);
    } catch (e: any) {
      const d = e?.response?.data;
      if (d?.message) {
        setError(d.message);
        setEscaneado(d.escaneado === true);
        setRequiereClave(d.requiereClave === true);
        if (d.ocrIntentado) setOcrIntentado(true);
      } else {
        /* La respuesta NO trae nuestro JSON: la petición se cayó en el camino
         * —se agotó el tiempo, el servidor se quedó sin memoria a media página,
         * se fue la red—. Antes esto borraba el panel del OCR junto con el
         * aviso, y quedabas con un «No se pudo procesar» a secas y sin botón
         * para reintentar. Ahora el ofrecimiento se queda en pie y el mensaje
         * dice qué pasó. */
        setError(
          conOcr
            ? 'El servidor no terminó de reconocer el PDF (se cortó la conexión o se ' +
              'quedó sin memoria a media página). Vuelve a intentarlo; si se repite, ' +
              'sube el PDF original con su contraseña, o el CSV del portal.'
            : 'No se pudo procesar: no hubo respuesta del servidor. Revisa tu conexión ' +
              'y vuelve a intentarlo.',
        );
      }
    } finally { setBusy(false); }
  };

  const ext = resultado?.extraccion;

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-3xl max-h-[92vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b sticky top-0 bg-white">
          <div>
            <h3 className="font-bold text-gray-900">Cargar estado de cuenta</h3>
            <p className="text-xs text-gray-500">{cuenta.alias} · {cuenta.banco_nombre}</p>
          </div>
          <button onClick={onCerrar} className="text-gray-400 hover:text-gray-600"><X size={18} /></button>
        </div>

        <div className="p-5 space-y-4">
          {/* Cuando el PDF pide clave, el aviso vive DENTRO del panel azul, junto
              al campo donde se resuelve. Repetirlo aquí arriba en rojo sólo
              pintaba de error lo que es un paso que falta. */}
          {error && !requiereClave && (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{error}</p>
          )}

          {/* ── El PDF pide contraseña ──
              Va ANTES del panel de OCR porque es el camino bueno: con la clave
              se lee el texto original, exacto. El rodeo de reimprimir el PDF
              con una «impresora digital» para quitarle la clave es justo lo que
              lo convierte en una foto y obliga al OCR. */}
          {requiereClave && (
            <div className="rounded-lg border border-sky-300 bg-sky-50 p-3 space-y-2">
              {/* El mensaje del servidor distingue «está protegido» de «esa clave
                  no abre», que es justo lo que hay que leer al segundo intento. */}
              <p className="text-sm text-sky-900">
                {error || (
                  <>
                    <b>Este PDF está protegido con contraseña.</b> Escríbela y lo leo tal
                    cual, con sus cifras exactas — sin OCR.
                  </>
                )}
              </p>
              <div className="flex items-center gap-2">
                <input type="password" value={clavePdf} autoComplete="off"
                  onChange={(e) => setClavePdf(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && clavePdf && !busy) procesar(); }}
                  placeholder="Contraseña del PDF"
                  className="input text-sm w-64" />
                <button type="button" onClick={() => procesar()} disabled={busy || !clavePdf}
                  className="px-3 py-1.5 text-sm bg-sky-600 text-white rounded-lg hover:bg-sky-700 disabled:opacity-50">
                  {busy ? 'Abriendo…' : 'Abrir con la contraseña'}
                </button>
              </div>
              <p className="text-[11px] text-sky-800">
                La clave se usa para abrir el archivo y <b>no se guarda</b> en ningún lado.
                No vuelvas a imprimir el PDF para quitarle la contraseña: eso lo deja sin
                texto y entonces sólo queda el OCR, que es lento y hay que cotejarlo.
              </p>
            </div>
          )}

          {/* ── El PDF está escaneado: el OCR se ofrece aquí mismo ──
              Es caro (segundos por página), así que no corre solo: corre cuando
              alguien lo pide, que es justo cuando vale la pena pagarlo. */}
          {escaneado && !ocrIntentado && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 space-y-2">
              <p className="text-sm text-amber-900">
                <b>Este PDF es una foto del estado de cuenta</b>, no trae texto que se pueda
                leer. Puedo reconocerlo con <b>OCR</b> aquí mismo.
              </p>
              <p className="text-[11px] text-amber-800">
                Tarda unos segundos por página y <b>no es exacto</b>: al terminar hay que
                cotejar los importes contra el papel. El cuadre de saldos avisa si una cifra
                salió mal. Si tienes el PDF del portal o el CSV, ésos son mejores.
              </p>
              <button type="button" onClick={() => procesar(true)} disabled={busy}
                className="px-3 py-1.5 text-sm bg-amber-600 text-white rounded-lg hover:bg-amber-700 disabled:opacity-50">
                {busy ? 'Reconociendo… (no cierres esta ventana)' : 'Leerlo con OCR'}
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 max-w-sm">
            <label className="block">
              <span className="text-xs text-gray-600">Mes</span>
              <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input w-full">
                {MESES.slice(1).map((m, i) => <option key={m} value={i + 1}>{m}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-gray-600">Año</span>
              <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input w-full">
                {aniosContables().map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
          </div>

          {/* ── De dónde sale el texto ──
              El CSV del portal es siempre mejor que el PDF: no hay nada que
              adivinar sobre las columnas. Se dice, para que quien tenga los dos
              elija el bueno. */}
          <div className="rounded-lg border p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <p className="text-xs font-medium text-gray-700">1 · El documento</p>
              <button type="button" onClick={() => api.descargarPlantillaEstado()}
                className="text-[11px] text-emerald-700 hover:underline">
                ↓ Plantilla de Excel
              </button>
            </div>
            <input type="file" accept=".pdf,.csv,.txt,.xlsx,.xls,text/plain"
              onChange={(e) => { setArchivo(e.target.files?.[0] || null); setResultado(null); }}
              className="text-sm" />
            <p className="text-[11px] text-gray-500">
              Si tu banco da <b>CSV</b>, úsalo: es más confiable que el PDF porque no hay
              que adivinar dónde termina una columna y empieza otra. Si sólo tienes un
              <b> resumen</b>, baja la <b>plantilla de Excel</b>, captúralo y súbelo. Un PDF
              {' '}<b>escaneado</b> (una foto) sí se puede: al subirlo te ofrezco leerlo con
              {' '}<b>OCR</b>, que tarda y hay que cotejar las cifras.
            </p>
            <p className="text-[11px] text-sky-800 bg-sky-50 border border-sky-200 rounded px-2 py-1.5">
              <b>¿Tu banco manda el PDF con contraseña?</b> Sube el archivo <b>original</b>,
              tal como llegó: te pido la clave y lo leo exacto. No lo reimprimas con una
              «impresora digital» para quitarle la protección — eso borra el texto y lo
              deja convertido en una foto.
            </p>
          </div>

          <div className="rounded-lg border p-3 space-y-2">
            <p className="text-xs font-medium text-gray-700">
              …o pega el texto {archivo && <span className="text-gray-400">(se ignora si subiste archivo)</span>}
            </p>
            <textarea value={texto} onChange={(e) => { setTexto(e.target.value); setResultado(null); }}
              rows={6} disabled={!!archivo}
              placeholder={'SALDO INICIAL   23,500.00\n6-JUL-26  TRANSFERENCIA SPEI ENVIADA  3,500.00  20,000.00\n…'}
              className="input w-full font-mono text-xs disabled:bg-gray-50" />
          </div>

          {!resultado && (
            <div className="flex justify-end">
              {/* `() => procesar()` y no `procesar`: pasado directo, React le
                  entrega el evento del clic como primer argumento y `conOcr`
                  llegaría como un objeto —siempre verdadero—, o sea OCR en cada
                  carga sin que nadie lo pidiera. */}
              <button onClick={() => procesar()} disabled={busy || (!archivo && !texto.trim())}
                className="px-4 py-2 text-sm bg-emerald-600 text-white rounded-lg hover:bg-emerald-700 disabled:opacity-50">
                {busy ? 'Procesando…' : 'Procesar y guardar'}
              </button>
            </div>
          )}

          {/* ── El resultado: lo primero es si CUADRA ──
              Un extractor que no dice que descuadró es peor que uno que no
              extrae nada: alguien va a programar pagos contra un saldo
              inventado. */}
          {ext && (
            <div className="space-y-3">
              {/* Si el texto salió del OCR hay que decirlo JUNTO a las cifras,
                  no en un log: son cifras reconocidas por una máquina y alguien
                  tiene que cotejarlas contra el papel. */}
              {resultado?.avisoLectura && (
                <p className="text-sm text-amber-900 bg-amber-50 border border-amber-300 rounded px-3 py-2">
                  {resultado.avisoLectura}
                </p>
              )}
              <div className={`rounded-lg border p-3 ${
                ext.cuadra ? 'bg-emerald-50 border-emerald-200' : 'bg-rose-50 border-rose-200'
              }`}>
                <p className={`font-semibold flex items-center gap-2 ${
                  ext.cuadra ? 'text-emerald-900' : 'text-rose-900'
                }`}>
                  {ext.cuadra ? <CheckCircle2 size={16} /> : <AlertTriangle size={16} />}
                  {ext.cuadra
                    ? (ext.esTarjeta ? 'Cuadra: adeudo anterior + cargos − pagos = adeudo actual' : 'Cuadra con el saldo final del documento')
                    : 'NO cuadra — revísalo antes de usar este saldo'}
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-2 text-sm">
                  <Cifra r={ext.esTarjeta ? 'Emisor' : 'Banco'} v={ext.banco} />
                  <Cifra r="Movimientos" v={String(ext.movimientos.length)} />
                  <Cifra r={ext.esTarjeta ? 'Pagos' : 'Retiros'} v={money(ext.totalRetiros)} />
                  <Cifra r={ext.esTarjeta ? 'Cargos' : 'Depósitos'} v={money(ext.totalDepositos)} />
                  <Cifra r={ext.esTarjeta ? 'Adeudo anterior' : 'Saldo inicial'} v={ext.saldoInicial === null ? '—' : money(ext.saldoInicial)} />
                  <Cifra r={ext.esTarjeta ? 'Adeudo actual' : 'Saldo final'} v={ext.saldoFinal === null ? '—' : money(ext.saldoFinal)} />
                </div>
                {/* ── EL PERIODO QUE CUBRE EL DOCUMENTO ──
                    No todo banco cierra a fin de mes: Banamex corta el 26, así
                    que un estado va del 27 de un mes al 26 del siguiente. El
                    mes de arriba es la ETIQUETA con la que se archiva; esto es
                    lo que el documento abarca de verdad, y es lo que se
                    encadena con el estado anterior. */}
                {resultado.estado?.periodo_inicio && resultado.estado?.periodo_fin && (
                  <p className="text-xs text-gray-600 mt-2">
                    Cubre del <b>{fechaMx(resultado.estado.periodo_inicio)}</b> al{' '}
                    <b>{fechaMx(resultado.estado.periodo_fin)}</b>.
                  </p>
                )}

                {/* ── El enlace con el estado anterior ──
                    Cada estado puede cuadrar CONSIGO MISMO y la serie estar
                    rota: basta con que falte uno para que todos los saldos
                    posteriores arrastren el hueco, y cada uno por separado se
                    vea perfecto. */}
                {resultado.enlaza === false && (
                  <p className="text-sm text-rose-900 bg-rose-100 border border-rose-300 rounded px-3 py-2 mt-2 flex items-start gap-2">
                    <AlertTriangle size={14} className="mt-0.5 shrink-0" />
                    <span>
                      <b>No enlaza con el estado anterior.</b> El saldo con el que abre
                      éste no es el que cerró el anterior — revisa el aviso de abajo: o
                      falta un periodo de por medio, o una de las dos cargas está
                      incompleta.
                    </span>
                  </p>
                )}
                {resultado.enlaza === true && (
                  <p className="text-xs text-emerald-800 mt-2">
                    Enlaza con el estado anterior: abre donde el pasado cerró.
                  </p>
                )}
                {resultado.reemplazo && (
                  <p className="text-xs text-amber-800 mt-2">
                    Ya había un estado que cubría estos días: éste lo <b>reemplazó</b>.
                    Los mismos días cargados dos veces darían el saldo del doble.
                  </p>
                )}
              </div>

              {/* ── COBRADOR DE PAGOS (Stripe y parecidos) ──
                  No es un banco: recibe el ingreso, se queda su comisión CON IVA
                  y lo que resta lo manda a un banco de verdad. La comisión es un
                  gasto con IVA ACREDITABLE, así que se desglosa (÷1.16) en vez de
                  dejarla metida en el neto depositado, donde se perdería. */}
              {ext.comisiones && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
                  <p className="font-semibold text-indigo-900 text-sm">
                    Comisión del cobrador en el periodo
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-2 text-sm">
                    <Cifra r="Comisión (con IVA)" v={money(ext.comisiones.total)} />
                    <Cifra r="Base (gasto)" v={money(ext.comisiones.base)} />
                    <Cifra r={`IVA acreditable (${Math.round(ext.comisiones.tasa * 100)}%)`} v={money(ext.comisiones.iva)} />
                    {ext.comisiones.porCobros != null && (
                      <Cifra r="Retenida en los cobros" v={money(ext.comisiones.porCobros)} />
                    )}
                    {ext.comisiones.porFacturacion != null && (
                      <Cifra r="Cargos de facturación" v={money(ext.comisiones.porFacturacion)} />
                    )}
                  </div>
                  <p className="text-[11px] text-indigo-800 mt-2">
                    La comisión viene con IVA incluido: la base es <b>comisión ÷ 1.16</b> y el IVA la
                    diferencia. Este desglose es el papel de trabajo —para <b>acreditar</b> el IVA hace
                    falta el CFDI que el cobrador emite por sus comisiones—.
                  </p>
                </div>
              )}

              {/* ── INVERSIÓN DIARIA (Revolut «Rendimientos Diarios») ──
                  Viene aunque se haya cargado la chequera, para que se sepa que
                  existe. Cada verificación compara los movimientos contra lo que el
                  propio estado declara: nada sale de una tasa escrita en NEXO. */}
              {ext.inversion && (
                <div className={`rounded-lg border p-3 ${ext.inversion.cuadra ? 'border-sky-200 bg-sky-50/60' : 'border-rose-300 bg-rose-50'}`}>
                  <p className="font-semibold text-sky-900 text-sm">
                    Inversión «{ext.inversion.producto}»
                    {ext.producto === 'inversion' ? ' — estos son los movimientos cargados' : ' — no se cargó: va en su propia cuenta de inversión'}
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-2 text-sm">
                    <Cifra r="Saldo inicial" v={money(ext.inversion.saldoInicial)} />
                    <Cifra r="Aportaciones" v={money(ext.inversion.aportaciones)} />
                    <Cifra r={`Rendimientos netos (${ext.inversion.diasConRendimiento} días)`} v={money(ext.inversion.rendimientosNetos)} />
                    <Cifra r="Saldo final" v={money(ext.inversion.saldoFinal)} />
                    {ext.inversion.interesBruto != null && <Cifra r={`Interés bruto (tasa ${ext.inversion.tasaAnualBruta}% anual)`} v={money(ext.inversion.interesBruto)} />}
                    {ext.inversion.retencion != null && <Cifra r="ISR retenido" v={money(ext.inversion.retencion)} />}
                    {ext.inversion.brutoRecalculado != null && <Cifra r={`Interés recalculado (base ${ext.inversion.baseDias})`} v={money(ext.inversion.brutoRecalculado)} />}
                    {ext.inversion.gatNominal != null && <Cifra r="GAT nominal / real" v={`${ext.inversion.gatNominal}% / ${ext.inversion.gatReal}%`} />}
                  </div>
                  <ul className="mt-2 space-y-0.5 text-xs">
                    {ext.inversion.verificaciones.map((x: any, i: number) => (
                      <li key={i} className={x.ok ? 'text-emerald-800' : 'text-rose-800 font-medium'}>
                        {x.ok ? '✓' : '✗'} {x.prueba} <span className="text-gray-500">— {x.detalle}</span>
                      </li>
                    ))}
                  </ul>
                  <p className="text-[11px] text-sky-800 mt-2">
                    Los renglones van con el rendimiento <b>neto</b>, que es lo que mueve el saldo. La
                    póliza se arma sola: el ingreso por intereses va por el <b>bruto</b> y el ISR retenido aparte.
                    {ext.inversion.retencionAnualImplicita != null &&
                      ` La retención equivale a ≈${ext.inversion.retencionAnualImplicita}% anual sobre el saldo promedio.`}
                  </p>
                </div>
              )}

              {/* Cargos con IVA que no son comisión (Revolut: redondeos en Revpoints),
                  cotejados contra el CFDI que el banco adjunta al PDF. */}
              {ext.cargosConIva && (
                <div className="rounded-lg border border-indigo-200 bg-indigo-50/60 p-3">
                  <p className="font-semibold text-indigo-900 text-sm">
                    {ext.cargosConIva.concepto} ({ext.cargosConIva.veces} cargos)
                  </p>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mt-2 text-sm">
                    <Cifra r="Total (con IVA)" v={money(ext.cargosConIva.total)} />
                    <Cifra r="Base" v={money(ext.cargosConIva.base)} />
                    <Cifra r="IVA" v={money(ext.cargosConIva.iva)} />
                  </div>
                  <p className="text-[11px] text-indigo-800 mt-2">
                    {ext.cargosConIva.cfdi
                      ? <>CFDI {ext.cargosConIva.cfdi.uuid} a {ext.cargosConIva.cfdi.rfcReceptor}: total {money(ext.cargosConIva.cfdi.total)}
                          {ext.cargosConIva.cfdi.cuadra ? ' — casa con los cargos.' : ' — NO casa con los cargos.'}</>
                      : 'El PDF no trae el CFDI de estos cargos: para acreditar el IVA hace falta pedirlo al banco.'}
                  </p>
                </div>
              )}

              {/* Pólizas automáticas: rendimientos, cargos con IVA, traspasos con la inversión. */}
              {resultado.polizas?.length > 0 && (
                <div className="rounded-lg border border-gray-200 bg-white p-3">
                  <div className="flex items-center justify-between gap-2">
                    <p className="font-semibold text-gray-900 text-sm">Pólizas automáticas</p>
                    {resultado.polizas.some((p: any) => p.estado === 'ESPERA' || p.estado === 'ERROR') && (
                      <button type="button" disabled={busy}
                        onClick={async () => {
                          setBusy(true);
                          try {
                            const r = await api.polizasAutomaticas(resultado.estado.id);
                            setResultado({ ...resultado, polizas: r.data || [] });
                          } catch (e: any) { setError(e?.response?.data?.message || e.message || 'No se pudo.'); }
                          finally { setBusy(false); }
                        }}
                        className="text-xs border rounded px-2 py-1 hover:bg-gray-50 disabled:opacity-50">
                        Volver a intentar
                      </button>
                    )}
                  </div>
                  <ul className="mt-2 space-y-1.5 text-xs">
                    {resultado.polizas.map((p: any, i: number) => (
                      <li key={i} className={`rounded px-2 py-1.5 border ${
                        p.estado === 'HECHA' || p.estado === 'YA_ESTABA' ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                          : p.estado === 'ESPERA' ? 'border-amber-200 bg-amber-50 text-amber-900'
                          : p.estado === 'ERROR' ? 'border-rose-200 bg-rose-50 text-rose-900'
                          : 'border-gray-200 bg-gray-50 text-gray-800'}`}>
                        <span className="font-medium">
                          {p.estado === 'HECHA' || p.estado === 'YA_ESTABA' ? '✓ ' : p.estado === 'ESPERA' ? '⏳ ' : '⚠ '}
                        </span>
                        {p.mensaje}
                        {p.avisos?.map((a: string, j: number) => <span key={j} className="block text-[11px] opacity-80 mt-0.5">· {a}</span>)}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {ext.avisos.map((a: string, i: number) => (
                <p key={i} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
                  {a}
                </p>
              ))}

              <div className="border rounded-lg overflow-x-auto">
                <table className="w-full text-xs tabular-nums">
                  <thead className="bg-gray-50 border-b text-gray-600">
                    <tr>
                      <th className="px-2 py-2 text-left w-24">Fecha</th>
                      <th className="px-2 py-2 text-left">Concepto</th>
                      <th className="px-2 py-2 text-right w-24">{ext.esTarjeta ? 'Pago' : 'Retiro'}</th>
                      <th className="px-2 py-2 text-right w-24">{ext.esTarjeta ? 'Cargo' : 'Depósito'}</th>
                      <th className="px-2 py-2 text-right w-28">{ext.esTarjeta ? 'Adeudo' : 'Saldo'}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {ext.movimientos.map((m: any, i: number) => (
                      <tr key={i} className={m.inferido ? 'bg-amber-50' : ''}>
                        <td className="px-2 py-1.5">{fechaMx(m.fecha)}</td>
                        <td className="px-2 py-1.5">
                          {m.concepto}
                          {m.inferido && (
                            <span className="ml-1.5 text-[10px] px-1.5 py-0.5 bg-amber-200 text-amber-900 rounded">
                              inferido
                            </span>
                          )}
                          {m.advertencia && (
                            <span className="block text-[11px] text-amber-700">{m.advertencia}</span>
                          )}
                        </td>
                        <td className={`px-2 py-1.5 text-right ${ext.esTarjeta ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {m.retiro ? money(m.retiro) : ''}
                        </td>
                        <td className={`px-2 py-1.5 text-right ${ext.esTarjeta ? 'text-rose-700' : 'text-emerald-700'}`}>
                          {m.deposito ? money(m.deposito) : ''}
                        </td>
                        <td className="px-2 py-1.5 text-right font-medium">
                          {money(m.saldo ?? m.saldoCalculado)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end gap-2">
                {/* El archivo puente: las mismas columnas del banco, ya
                    normalizadas, para llevarlas a contabilidad o a Excel. */}
                <button
                  onClick={() => api.descargarCsvEstado(
                    resultado.estado.id,
                    `${cuenta.alias.replace(/[^\w-]+/g, '_')}-${anio}-${String(mes).padStart(2, '0')}.csv`)}
                  className="mr-auto px-4 py-2 text-sm border rounded-lg text-gray-700 hover:bg-gray-50 flex items-center gap-1.5">
                  <FileText size={14} /> Bajar CSV
                </button>
                <button onClick={() => setResultado(null)}
                  className="px-4 py-2 text-sm text-gray-600 hover:bg-gray-100 rounded-lg">
                  Cargar otro
                </button>
                <button onClick={onListo}
                  className="px-4 py-2 text-sm bg-emerald-600 text-white rounded-lg hover:bg-emerald-700">
                  Listo
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Cifra({ r, v }: { r: string; v: string }) {
  return (
    <div>
      <p className="text-[10px] uppercase tracking-wide text-gray-500">{r}</p>
      <p className="font-semibold text-gray-900">{v}</p>
    </div>
  );
}

export default BancosCuentas;
