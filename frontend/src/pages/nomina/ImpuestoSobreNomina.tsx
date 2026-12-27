/**
 * Impuesto sobre nómina: el estado y su tasa.
 *
 * QUÉ SE CAPTURA
 * El estado, de la lista de las 32 entidades, y su tasa con un entero y dos
 * decimales. Con eso cada nómina calcula el impuesto y su póliza registra el
 * gasto y el pasivo. NEXO no trae ninguna tasa puesta: cada estado fija la suya
 * y la cambia, y una supuesta acabaría en la contabilidad sin que nadie la
 * hubiera elegido.
 *
 * UNA EMPRESA PUEDE TENER VARIOS
 * El impuesto se le paga al estado donde trabaja cada persona, que es el que
 * trae su expediente. Por eso abajo se listan los estados donde hay gente y no
 * hay tasa: la nómina de esas personas saldría sin su impuesto.
 *
 * LA TASA NUEVA NO BORRA LA ANTERIOR
 * Se guarda con la fecha desde la que aplica. Lo que se pagó antes se queda con
 * la que regía.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, ChevronDown, ChevronRight, Landmark, Pencil, Save, Trash2 } from 'lucide-react';
import api from '@/services/api';
import { ComboBuscable } from '@/components/ComboBuscable';
import { CampoFecha, aTextoMx } from '@/components/CampoFecha';
import { useVeModulo } from '@/hooks/useVeModulo';
import { confirmar } from '@/utils/avisos';
import type { TasaIsn } from '@/types/isn';

const CAMPO = 'w-full border rounded-lg px-3 py-2 text-sm focus:ring-2 focus:ring-primary/30 focus:border-primary';

const enBlanco = () => ({
  estado: '', tasa: '', desde: `${new Date().getFullYear()}-01-01`, excluye: [] as string[],
});

/**
 * Lo que se puede ir tecleando: un entero, el punto y hasta dos decimales. La
 * coma se vuelve punto porque aquí no puede ser separador de miles: sólo cabe un
 * entero. Lo que no embona no se escribe.
 */
function alTeclear(antes: string, v: string): string {
  const limpio = v.replace(',', '.').replace(/[^\d.]/g, '');
  return /^\d?(\.\d{0,2})?$/.test(limpio) ? limpio : antes;
}

/** «3» → «3.00», «3.5» → «3.50»; lo que no es una tasa queda como está. */
function completa(v: string): string {
  const m = /^(\d?)(?:\.(\d{0,2}))?$/.exec(v);
  if (!m || (!m[1] && !m[2])) return v === '.' ? '' : v;
  return `${m[1] || '0'}.${(m[2] || '').padEnd(2, '0')}`;
}

/** Tasa (3.00) de una base en pesos enteros, en centavos exactos. */
const ejemplo = (tasa: string) => {
  const centesimas = Number(tasa.replace('.', ''));
  return (100000 * centesimas / 10000).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
};

const gente = (n: number) => `${n} trabajador${n === 1 ? '' : 'es'}`;

export function ImpuestoSobreNomina({ esAdmin }: { esAdmin: boolean }) {
  const qc = useQueryClient();
  const ve = useVeModulo();
  const q = useQuery({
    queryKey: ['nomina-isn'], queryFn: () => api.getIsn(),
    /* Los trabajadores y las cuentas se mueven en otras pantallas. */
    refetchOnMount: 'always',
  });
  const d = q.data?.data;

  const [form, setForm] = useState(enBlanco);
  const [tocado, setTocado] = useState(false);
  const [verConceptos, setVerConceptos] = useState(false);
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const campoTasa = useRef<HTMLInputElement>(null);

  const pon = (c: Partial<ReturnType<typeof enBlanco>>) => { setTocado(true); setForm((f) => ({ ...f, ...c })); };

  /* Se propone el estado donde hay más gente sin tasa: en casi todas las empresas
   * es el único, y elegirlo de una lista de 32 sería trabajo de más. */
  useEffect(() => {
    if (tocado || form.estado || !d?.sinTasa.length) return;
    setForm((f) => ({ ...f, estado: d.sinTasa[0].estado }));
  }, [d, tocado, form.estado]);

  const opciones = useMemo(
    () => (d?.estados || []).map((e) => ({ valor: e.clave, etiqueta: e.nombre, nota: e.clave })),
    [d?.estados]);
  const nombreDe = (clave: string) => d?.estados.find((e) => e.clave === clave)?.nombre || clave;

  const recalcular = () => {
    for (const k of ['prenomina', 'ptu', 'nomina-poliza-periodo', 'nomina-poliza']) {
      qc.invalidateQueries({ queryKey: [k] });
    }
  };

  const guardar = useMutation({
    mutationFn: (x: ReturnType<typeof enBlanco>) => api.guardarIsn(x),
    onSuccess: (r, x) => {
      qc.setQueryData(['nomina-isn'], r);
      recalcular();
      setError('');
      setAviso(`Guardado: ${nombreDe(x.estado)}, ${x.tasa} % desde el ${aTextoMx(x.desde)}.`);
      setForm(enBlanco()); setTocado(true); setVerConceptos(false);
    },
    onError: (e: any) => { setAviso(''); setError(e?.response?.data?.message || 'No se pudo guardar la tasa.'); },
  });

  const quitar = async (t: TasaIsn) => {
    if (!await confirmar(
      `¿Quitar la tasa de ${t.nombre}, ${t.tasa} % desde el ${aTextoMx(t.desde)}?\n\n` +
      'Las nóminas que la usen dejarán de calcular ese impuesto. Las pólizas ya generadas no cambian.')) return;
    setAviso(''); setError('');
    try {
      qc.setQueryData(['nomina-isn'], await api.quitarIsn(t.id));
      recalcular();
      setAviso(`Se quitó la tasa de ${t.nombre}.`);
    } catch (e: any) { setError(e?.response?.data?.message || 'No se pudo quitar la tasa.'); }
  };

  const cambiar = (t: TasaIsn) => {
    setTocado(true); setAviso(''); setError('');
    setForm({ estado: t.estado, tasa: t.tasa, desde: t.desde, excluye: t.excluye });
    setVerConceptos(t.excluye.length > 0);
    campoTasa.current?.focus();
  };

  const tasaLista = /^\d\.\d{2}$/.test(completa(form.tasa));
  const yaHay = d?.tasas.find((t) => t.estado === form.estado && t.desde === form.desde);
  const anterior = d?.tasas.find((t) => t.estado === form.estado && t.vigente && t.desde < form.desde);
  const faltaCuenta = d ? [!d.cuentas.gasto && 'la de gasto', !d.cuentas.pasivo && 'la de pasivo'].filter(Boolean) : [];

  const enviar = (e: React.FormEvent) => {
    e.preventDefault();
    guardar.mutate({ ...form, tasa: completa(form.tasa) });
  };

  return (
    <section aria-labelledby="titulo-isn" className="bg-white rounded-lg shadow border p-5 space-y-5">
      <div>
        <h2 id="titulo-isn" className="font-semibold flex items-center gap-2 text-slate-700">
          <Landmark size={18} /> Impuesto sobre nómina
        </h2>
        <p className="text-xs text-gray-500 mt-1">
          Lo cobra el estado y lo paga la empresa: no se le descuenta al trabajador. Con la tasa
          capturada, cada nómina lo calcula y su póliza registra el gasto y el pasivo.
        </p>
      </div>

      {q.isLoading && <p className="text-sm text-gray-500">Cargando…</p>}
      {q.isError && (
        <p className="text-sm text-rose-700">
          {(q.error as any)?.response?.data?.message || 'No se pudieron leer las tasas.'}
        </p>
      )}

      {aviso && <p className="bg-emerald-50 border border-emerald-200 text-emerald-900 px-3 py-2 rounded-lg text-sm">{aviso}</p>}
      {error && <p className="bg-rose-50 border border-rose-200 text-rose-700 px-3 py-2 rounded-lg text-sm">{error}</p>}

      {d && esAdmin && (
        <form onSubmit={enviar} className="space-y-4">
          <div className="grid sm:grid-cols-[minmax(0,1fr)_8rem] gap-4 items-start">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1">Estado</label>
              <ComboBuscable
                opciones={opciones} value={form.estado} maximo={32}
                onChange={(v) => pon({ estado: v })}
                placeholder="Escribe o elige el estado" inputClassName="py-2" />
            </div>
            <div>
              <label htmlFor="isn-tasa" className="block text-sm font-medium text-gray-700 mb-1">Tasa (%)</label>
              <input
                ref={campoTasa} id="isn-tasa" inputMode="decimal" autoComplete="off" placeholder="3.00"
                className={`${CAMPO} text-right tabular-nums`}
                value={form.tasa}
                onChange={(e) => pon({ tasa: alTeclear(form.tasa, e.target.value) })}
                onBlur={() => form.tasa && pon({ tasa: completa(form.tasa) })} />
            </div>
          </div>
          <p className="text-xs text-gray-500">
            {tasaLista
              ? <>Con {completa(form.tasa)} %, de $100,000.00 pagados son <b className="text-gray-700">{ejemplo(completa(form.tasa))}</b>.</>
              : <>La tasa lleva un entero y dos decimales: tres por ciento es 3.00.</>}
          </p>

          <div className="grid sm:grid-cols-[11rem_minmax(0,1fr)] gap-x-4 gap-y-1 items-end">
            <div>
              <label htmlFor="isn-desde" className="block text-sm font-medium text-gray-700 mb-1">Aplica desde</label>
              <CampoFecha id="isn-desde" value={form.desde} onChange={(iso) => pon({ desde: iso })} />
            </div>
            <p className="text-xs text-gray-500 sm:pb-1">
              Si la tasa cambia, captura la nueva con su fecha: la anterior se queda para lo que ya se pagó.
            </p>
          </div>

          <div>
            <button type="button" aria-expanded={verConceptos} onClick={() => setVerConceptos((v) => !v)}
              className="text-sm text-primary hover:underline inline-flex items-center gap-1">
              {verConceptos ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              Conceptos que tu estado no grava{form.excluye.length ? ` (${form.excluye.length})` : ''}
            </button>
            {verConceptos && (
              <div className="mt-2 border rounded-lg p-3">
                <p className="text-xs text-gray-500 mb-2">
                  El impuesto se calcula sobre todo lo pagado, menos faltas e incapacidades. Cada estado
                  decide qué más deja fuera —hay los que no gravan la PTU o las indemnizaciones—: marca
                  aquí lo que diga la ley del tuyo.
                </p>
                <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1">
                  {d.conceptos.map((c) => (
                    <label key={c.clave} className="flex items-start gap-2 text-sm text-gray-700">
                      <input type="checkbox" className="mt-1"
                        checked={form.excluye.includes(c.clave)}
                        onChange={(e) => pon({
                          excluye: e.target.checked
                            ? [...form.excluye, c.clave]
                            : form.excluye.filter((x) => x !== c.clave),
                        })} />
                      <span>{c.nombre}</span>
                    </label>
                  ))}
                </div>
              </div>
            )}
          </div>

          {yaHay && yaHay.tasa !== completa(form.tasa) && tasaLista && (
            <p className="text-xs text-amber-800">
              {yaHay.nombre} ya tiene {yaHay.tasa} % desde esa fecha: se va a corregir a {completa(form.tasa)} %.
            </p>
          )}
          {!yaHay && anterior && tasaLista && (
            <p className="text-xs text-gray-600">
              {anterior.nombre} tiene {anterior.tasa} % desde el {aTextoMx(anterior.desde)}: seguirá
              aplicando a lo que se pagó antes del {aTextoMx(form.desde)}.
            </p>
          )}

          <button type="submit" disabled={guardar.isPending || !form.estado || !tasaLista || !form.desde}
            className="flex items-center gap-2 bg-primary text-white px-5 py-2.5 rounded-lg hover:bg-blue-600 disabled:opacity-50">
            <Save size={16} /> {guardar.isPending ? 'Guardando…' : 'Guardar tasa'}
          </button>
        </form>
      )}

      {d && d.tasas.length > 0 && (
        <div className="border-t pt-4 overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-gray-500 text-left">
                <th className="font-medium pb-1">Estado</th>
                <th className="font-medium pb-1 text-right">Tasa</th>
                <th className="font-medium pb-1 pl-4">Desde</th>
                <th className="font-medium pb-1 text-right">Trabajadores</th>
                {esAdmin && <th className="pb-1"><span className="sr-only">Acciones</span></th>}
              </tr>
            </thead>
            <tbody className="divide-y">
              {d.tasas.map((t) => {
                const empieza = !t.vigente && !d.tasas.some((o) => o.estado === t.estado && o.vigente && o.desde > t.desde);
                return (
                  <tr key={t.id} className={t.vigente ? '' : 'text-gray-500'}>
                    <td className="py-1.5">
                      {t.nombre}
                      {t.excluye.length > 0 && (
                        <span className="block text-[11px] text-gray-500">
                          no grava {t.excluye.map((c) => d.conceptos.find((x) => x.clave === c)?.nombre || c).join(', ')}
                        </span>
                      )}
                    </td>
                    <td className="py-1.5 text-right tabular-nums font-medium">{t.tasa} %</td>
                    <td className="py-1.5 pl-4 whitespace-nowrap">
                      {aTextoMx(t.desde)}
                      {!t.vigente && <span className="text-[11px]"> · {empieza ? 'aún no empieza' : 'anterior'}</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">{t.vigente ? t.trabajadores : ''}</td>
                    {esAdmin && (
                      <td className="py-1.5 text-right whitespace-nowrap">
                        <button type="button" onClick={() => cambiar(t)} title={`Cambiar la tasa de ${t.nombre}`}
                          aria-label={`Cambiar la tasa de ${t.nombre}`}
                          className="p-1.5 text-gray-500 hover:text-primary"><Pencil size={14} /></button>
                        <button type="button" onClick={() => quitar(t)} title={`Quitar la tasa de ${t.nombre}`}
                          aria-label={`Quitar la tasa de ${t.nombre}`}
                          className="p-1.5 text-gray-500 hover:text-rose-600"><Trash2 size={14} /></button>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {faltaCuenta.length === 0 && (
            <p className="text-xs text-gray-500 mt-2">
              En la póliza de la nómina: gasto a la cuenta <span className="font-mono">{d.cuentas.gasto}</span> y
              pasivo a la <span className="font-mono">{d.cuentas.pasivo}</span>.
            </p>
          )}
        </div>
      )}

      {/* Lo que dejaría una nómina sin su impuesto, o sin poderse contabilizar. */}
      {d && (d.sinTasa.length > 0 || d.sinEstado > 0 || (d.tasas.length > 0 && faltaCuenta.length > 0)) && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 px-4 py-3 rounded-lg text-sm space-y-1.5">
          {d.sinTasa.map((s) => (
            <p key={s.estado} className="flex items-start gap-1.5">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                {s.nombre}: {gente(s.trabajadores)} y falta su tasa.{' '}
                {esAdmin && form.estado !== s.estado && (
                  <button type="button" className="underline" onClick={() => {
                    pon({ estado: s.estado, excluye: [] });
                    campoTasa.current?.focus();
                  }}>
                    Capturarla
                  </button>
                )}
              </span>
            </p>
          ))}
          {d.sinEstado > 0 && (
            <p className="flex items-start gap-1.5">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                {gente(d.sinEstado)} sin entidad federativa en su expediente: no se sabe a qué estado le toca su
                impuesto. <Link to="/nomina/empleados" className="underline">Completar en Personal</Link>
              </span>
            </p>
          )}
          {d.tasas.length > 0 && faltaCuenta.length > 0 && (
            <p className="flex items-start gap-1.5">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                Falta asignarle cuenta ({faltaCuenta.join(' y ')}): sin eso no se puede generar la póliza de la
                nómina.{' '}
                {ve('contabilidad')
                  ? <Link to="/contabilidad/asignacion?pestana=nomina&ver=egresos" className="underline">Asignar cuentas</Link>
                  : 'Se asigna en Contabilidad → Asignación de cuentas → Nómina.'}
              </span>
            </p>
          )}
        </div>
      )}
    </section>
  );
}
