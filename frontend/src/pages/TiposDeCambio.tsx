/**
 * TiposDeCambio — panel del servicio central de tipos de cambio.
 *
 * Dos cosas que el usuario necesita poder hacer sin llamar a nadie:
 *   1. Ver si el tipo de cambio de hoy ya entró (y si no, por qué).
 *   2. Capturarlo a mano cuando Banxico no respondió, para no quedarse sin
 *      poder facturar en dólares.
 */

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { RefreshCw, Save, Coins, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { aTextoMx } from '@/components/CampoFecha';
import api from '@/services/api';
import { CampoFecha } from '@/components/CampoFecha';
import { useAuthStore } from '@/store/auth';

const EXTRANJERAS = ['USD', 'EUR', 'GBP'] as const;
const NOMBRE: Record<string, string> = {
  MXN: 'Peso mexicano', USD: 'Dólar americano', EUR: 'Euro', GBP: 'Libra esterlina',
};

/** El día de calendario en México de un instante dado, como AAAA-MM-DD. */
function diaMexico(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Mexico_City', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(d);
}

function hoyMexico(): string {
  return diaMexico(new Date());
}

export function TiposDeCambioPage() {
  const qc = useQueryClient();
  const [moneda, setMoneda] = useState<string>('USD');
  const [fecha, setFecha] = useState(hoyMexico());
  const [valor, setValor] = useState('');
  const [aviso, setAviso] = useState<{ tipo: 'ok' | 'error'; texto: string } | null>(null);

  const cuadro = useQuery({ queryKey: ['tc'], queryFn: () => api.getExchangeRates() });
  const historia = useQuery({
    queryKey: ['tc-hist', moneda],
    queryFn: () => api.getExchangeRateHistory(moneda, 30),
  });
  const bitacora = useQuery({ queryKey: ['tc-log'], queryFn: () => api.getExchangeRateLog(20) });

  const refrescar = () => {
    qc.invalidateQueries({ queryKey: ['tc'] });
    qc.invalidateQueries({ queryKey: ['tc-hist'] });
    qc.invalidateQueries({ queryKey: ['tc-log'] });
  };

  const actualizar = useMutation({
    mutationFn: () => api.updateExchangeRates(),
    onSuccess: (r: any) => {
      setAviso(r.fallidas?.length
        ? { tipo: 'error', texto: `No se pudo actualizar: ${r.fallidas.map((f: any) => `${f.moneda} (${f.error})`).join(', ')}` }
        : { tipo: 'ok', texto: `${r.actualizadas.length} monedas actualizadas desde Banxico` });
      refrescar();
    },
    onError: (e: any) => setAviso({
      tipo: 'error',
      texto: e?.response?.data?.error || e?.message || 'No se pudo consultar Banxico',
    }),
  });

  const guardarManual = useMutation({
    mutationFn: () => api.setExchangeRateManual(moneda, fecha, Number(valor)),
    onSuccess: () => {
      setAviso({ tipo: 'ok', texto: `${moneda} guardado para el ${fecha}` });
      setValor('');
      refrescar();
    },
    onError: (e: any) => setAviso({
      tipo: 'error',
      texto: e?.response?.data?.error || e?.message || 'No se pudo guardar',
    }),
  });

  return (
    <div className="mx-auto max-w-[1200px] p-6">
      <div className="flex items-center justify-between mb-6">
        <div className="flex items-center gap-3">
          <div className="p-2 bg-emerald-100 rounded-lg"><Coins size={24} className="text-emerald-700" /></div>
          <div>
            <h1 className="text-xl font-semibold text-slate-800">Tipos de cambio</h1>
            <p className="text-xs text-slate-500">
              Valor del DOF, el que pide el SAT: el que Banxico determinó el día hábil anterior.
            </p>
          </div>
        </div>
        <button
          onClick={() => actualizar.mutate()}
          disabled={actualizar.isPending}
          className="inline-flex items-center gap-2 px-4 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium"
        >
          <RefreshCw size={16} className={actualizar.isPending ? 'animate-spin' : ''} />
          {actualizar.isPending ? 'Consultando…' : 'Actualizar desde Banxico'}
        </button>
      </div>

      {aviso && (
        <div className={`mb-4 p-3 rounded border text-sm flex items-start gap-2 ${
          aviso.tipo === 'ok'
            ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
            : 'bg-red-50 border-red-200 text-red-700'
        }`}>
          {aviso.tipo === 'ok' ? <CheckCircle2 size={16} className="mt-0.5" /> : <AlertTriangle size={16} className="mt-0.5" />}
          <span>{aviso.texto}</span>
        </div>
      )}

      <PanelTokenBanxico onCambio={refrescar} />

      {/* Cuadro de las cuatro monedas */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-6">
        {(cuadro.data?.items || []).map((t: any) => (
          <div key={t.moneda} className={`p-4 bg-white rounded-lg border ${
            t.error ? 'border-red-200' : t.vigente ? 'border-emerald-200' : 'border-amber-200'
          }`}>
            <div className="flex items-baseline justify-between">
              <span className="font-mono font-semibold text-slate-800">{t.moneda}</span>
              <span className="text-[11px] text-slate-400">{NOMBRE[t.moneda]}</span>
            </div>
            {t.error ? (
              <p className="mt-2 text-xs text-red-600">Sin registrar</p>
            ) : (
              <>
                <p className="mt-1 text-2xl font-semibold text-slate-900">{Number(t.valor).toFixed(4)}</p>
                <p className={`text-[11px] ${t.vigente ? 'text-emerald-700' : 'text-amber-700'}`}>
                  {t.vigente ? 'Vigente hoy' : `Arrastrado del ${aTextoMx(t.fecha)}`} · {t.fuente}
                </p>
              </>
            )}
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Captura manual */}
        <div className="bg-white rounded-lg border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-700 mb-1">Captura manual</h2>
          <p className="text-[11px] text-slate-500 mb-3">
            Para cuando Banxico no respondió. Lo capturado aquí gana sobre lo automático de esa fecha.
          </p>
          <div className="space-y-3">
            <label className="block">
              <span className="text-xs text-slate-500">Moneda</span>
              <select value={moneda} onChange={e => setMoneda(e.target.value)} className="input mt-1">
                {EXTRANJERAS.map(m => <option key={m} value={m}>{m} — {NOMBRE[m]}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-xs text-slate-500">Fecha en que rige</span>
              <CampoFecha value={fecha} onChange={setFecha} className="input mt-1" />
            </label>
            <label className="block">
              <span className="text-xs text-slate-500">Pesos por 1 {moneda}</span>
              <input
                type="number" step="0.000001" value={valor}
                onChange={e => setValor(e.target.value)}
                placeholder="17.523100" className="input mt-1 font-mono"
              />
            </label>
            <button
              onClick={() => guardarManual.mutate()}
              disabled={guardarManual.isPending || !valor || Number(valor) <= 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 bg-sky-600 hover:bg-sky-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium"
            >
              <Save size={16} /> Guardar
            </button>
          </div>
        </div>

        {/* Histórico */}
        <div className="bg-white rounded-lg border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-700 mb-3">Histórico de {moneda}</h2>
          <div className="max-h-80 overflow-y-auto">
            <table className="w-full text-xs">
              <thead className="text-slate-500 border-b border-slate-200">
                <tr><th className="text-left py-1">Rige</th><th className="text-right">Valor</th><th className="text-left pl-2">Fuente</th></tr>
              </thead>
              <tbody>
                {(historia.data?.items || []).map((h: any, i: number) => (
                  <tr key={i} className="border-b border-slate-50">
                    <td className="py-1 font-mono">{aTextoMx(h.fecha)}</td>
                    <td className="text-right font-mono">{Number(h.valor).toFixed(4)}</td>
                    <td className="pl-2 text-slate-400">{h.fuente}</td>
                  </tr>
                ))}
                {!historia.data?.items?.length && (
                  <tr><td colSpan={3} className="py-3 text-slate-400 text-center">Sin registros</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Bitácora */}
        <div className="bg-white rounded-lg border border-slate-200 p-4">
          <h2 className="text-sm font-semibold text-slate-700 mb-1">Bitácora</h2>
          <p className="text-[11px] text-slate-500 mb-3">Qué pasó en cada intento de actualización.</p>
          <div className="max-h-80 overflow-y-auto space-y-2">
            {(bitacora.data?.items || []).map((l: any, i: number) => (
              <div key={i} className="text-[11px] border-b border-slate-50 pb-1.5">
                <span className={`font-mono font-semibold ${
                  l.resultado === 'OK' ? 'text-emerald-700'
                  : l.resultado === 'ERROR' ? 'text-red-600' : 'text-amber-700'
                }`}>{l.resultado}</span>
                <span className="ml-1.5 font-mono text-slate-600">{l.moneda || '—'}</span>
                <span className="ml-1.5 text-slate-400">{l.origen}</span>
                <p className="text-slate-500">{l.detalle}</p>
              </div>
            ))}
            {!bitacora.data?.items?.length && (
              <p className="text-xs text-slate-400">Sin movimientos</p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * El token de Banxico, capturable aquí mismo.
 *
 * POR QUÉ VIVE EN ESTA PANTALLA Y NO EN UNA DE CONFIGURACIÓN
 * Porque es aquí donde el problema se ve. Sin token, la bitácora de abajo llena
 * un renglón diario que dice «OMITIDO: falta el token de Banxico», y hasta
 * hoy la única salida era que alguien con acceso al panel de Render escribiera
 * una variable de entorno y reiniciara el servicio. Quien lee ese renglón casi
 * nunca es esa persona. El token del SIE es gratuito y se saca del portal de
 * Banxico en un par de minutos; lo que faltaba era un lugar donde pegarlo.
 *
 * Cuando ya hay token esto es una línea discreta: lo que importa entonces son
 * los tipos de cambio, no la credencial.
 */
function PanelTokenBanxico({ onCambio }: { onCambio: () => void }) {
  const { user } = useAuthStore();
  const esAdmin = user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN';
  const [abierto, setAbierto] = useState(false);
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; texto: string } | null>(null);
  const qc = useQueryClient();

  const estado = useQuery({
    queryKey: ['banxico-token'],
    queryFn: () => api.getBanxicoTokenEstado(),
    enabled: esAdmin,
  });

  const guardar = useMutation({
    mutationFn: () => api.guardarBanxicoToken(token.trim()),
    onSuccess: (r: any) => {
      setMsg({ ok: true, texto: r.mensaje });
      setToken(''); setAbierto(false);
      qc.invalidateQueries({ queryKey: ['banxico-token'] });
      onCambio();
    },
    onError: (e: any) => setMsg({
      ok: false,
      texto: e?.response?.data?.mensaje || e?.message || 'No se pudo guardar el token.',
    }),
  });

  /* A quien no puede cambiarlo no se le enseña la credencial ni el hueco. */
  if (!esAdmin || estado.isLoading) return null;
  const d = estado.data;

  const campo = (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <input
        type="password" value={token} onChange={(e) => setToken(e.target.value)}
        placeholder="Pega aquí el token del SIE"
        className="input text-sm font-mono flex-1 min-w-[260px]"
        autoComplete="off" spellCheck={false}
      />
      <button
        onClick={() => guardar.mutate()}
        disabled={!token.trim() || guardar.isPending || !d?.bovedaLista}
        className="inline-flex items-center gap-2 px-3 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-300 text-white rounded-lg text-sm font-medium"
      >
        <Save size={15} />
        {guardar.isPending ? 'Probando con Banxico…' : 'Probar y guardar'}
      </button>
      {/* La bóveda es la que cifra. Sin ella no se puede guardar nada, y hay que
          decirlo ANTES de que teclee el token, no después de que falle. */}
      {!d?.bovedaLista && (
        <p className="w-full text-[11px] text-red-700">
          Falta la variable <span className="font-mono">SAT_VAULT_KEY</span> en el servidor: sin
          ella el token no se puede guardar cifrado. Mientras no exista, el token sólo puede
          ponerse como variable de entorno.
        </p>
      )}
      {d?.hay && (
        <button onClick={() => { setAbierto(false); setToken(''); setMsg(null); }}
          className="text-xs text-slate-500 hover:text-slate-700 underline">
          Cancelar
        </button>
      )}
      <p className="w-full text-[11px] text-slate-500">
        Se prueba contra Banxico <b>antes</b> de guardarlo: si lo rechaza no se escribe nada, para
        no pisar uno que ya servía. Se guarda cifrado y no vuelve a salir de aquí.{' '}
        <a href="https://www.banxico.org.mx/SieAPIRest/service/v1/token"
          target="_blank" rel="noreferrer" className="text-emerald-700 underline">
          Sacar un token gratis en Banxico
        </a>
      </p>
    </div>
  );

  if (!d?.hay) {
    return (
      <div className="mb-4 p-4 rounded-lg border border-amber-300 bg-amber-50">
        <div className="flex items-start gap-2">
          <AlertTriangle size={18} className="text-amber-600 mt-0.5 shrink-0" />
          <div className="flex-1">
            <h2 className="text-sm font-semibold text-amber-900">
              Falta el token de Banxico: no hay actualización automática
            </h2>
            <p className="text-xs text-amber-800 mt-0.5">
              El reloj de las 5:30 corre todos los días, pero sin token cada corrida sale
              «OMITIDA» y el tipo de cambio hay que capturarlo a mano. Es gratuito y se saca del
              portal de Banxico. Al pegarlo aquí entra de inmediato, sin reiniciar nada.
            </p>
            {campo}
            {msg && (
              <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.texto}</p>
            )}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="mb-4 px-3 py-2 rounded-lg border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
        <CheckCircle2 size={14} className="text-emerald-600" />
        <span>
          Token de Banxico configurado
          {d.cola && <> (termina en <span className="font-mono">{d.cola}</span>)</>}
          {d.origen === 'entorno' && ' · puesto como variable de entorno en el servidor'}
          {/* `actualizado` viene en UTC; el día que se enseña es el de México,
              o una captura de la noche aparecería como del día siguiente. */}
          {d.origen === 'base' && d.actualizado
            && ` · capturado el ${aTextoMx(diaMexico(new Date(d.actualizado)))}`}
        </span>
        <button onClick={() => { setAbierto(!abierto); setMsg(null); }}
          className="ml-auto text-emerald-700 hover:text-emerald-800 underline">
          {abierto ? 'Cerrar' : 'Cambiar'}
        </button>
      </div>
      {abierto && campo}
      {msg && <p className={`mt-2 text-xs ${msg.ok ? 'text-emerald-700' : 'text-red-700'}`}>{msg.texto}</p>}
    </div>
  );
}

export default TiposDeCambioPage;
