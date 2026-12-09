/**
 * VENTA RÁPIDA · Claves del SAT — ponerle su clave a lo que se vendió de prisa.
 *
 * DE DÓNDE SALEN ESTOS PRODUCTOS
 * Del mostrador. Llega un cliente, pide algo que la casa consigue fácil pero
 * que nunca se dio de alta, y la venta rápida lo captura con lo mínimo: qué es,
 * en cuánto se compró y en cuánto se vende. Nace con SKU `VR-n` y, si quien
 * vendía no sabía la clave del Anexo 20, con la **genérica 01010101**, que
 * quiere decir «no existe en el catálogo».
 *
 * POR QUÉ HAY QUE VOLVER
 * 01010101 es la clave que el SAT mira con lupa: un CFDI lleno de genéricas es
 * una invitación a que pregunten qué se vendió. Vender rápido estuvo bien —la
 * alternativa era mandar al cliente a esperar—, pero el pendiente queda, y sin
 * una pantalla que lo liste nadie se acuerda de cuáles fueron.
 *
 * LO QUE ESTA PANTALLA SÍ DICE Y OTRAS NO
 * Si ese producto **ya salió en una factura, y si esa factura ya se timbró**.
 * Cambia todo:
 *   · nunca facturado      → se le pone la clave buena y ahí muere;
 *   · facturado sin timbrar → todavía se corrige antes de timbrar;
 *   · YA TIMBRADO          → el renglón del CFDI guarda su propia clave. Cambiar
 *     el producto NO arregla el timbrado. Lo que se compone es de aquí en
 *     adelante, y la pantalla lo dice en lugar de dejar creer que se arregló.
 *
 * LO QUE NO HACE
 * No adivina la clave. Se busca en el catálogo del SAT y la elige una persona:
 * una clave inventada por parecido de texto, una vez timbrada, no se corrige.
 * Y no fusiona productos: si al ponerle la clave buena resulta gemelo de uno del
 * catálogo, el servidor se niega y dice con qué SKU está, porque dejar los dos
 * parte las existencias en dos.
 */
import { useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Info, RefreshCw, Tag, FileText } from 'lucide-react';
import api from '@/services/api';
import { SATPicker } from '@/components/SATPicker';
import { claseOpcion } from '@/utils/coloresOpciones';
import { useCapacidades, CAP } from '@/utils/capacidades';

/** La clave del Anexo 20 para lo que no tiene clave propia. */
const CLAVE_GENERICA = '01010101';

const dmy = (iso: string) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};
const pesos = (n: any) =>
  (Number(n) || 0).toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });

interface Vr {
  id: string;
  sku: string;
  name: string;
  clave_sat: string;
  unit_code: string;
  base_price: number;
  last_cost: number;
  created_at: string;
  pendiente: boolean;
  facturado: number;
  timbrado: number;
  vendido_pos: number;
}

type Filtro = 'pendientes' | 'todas';

export function ClavesVentaRapidaPage() {
  const qc = useQueryClient();
  /* El candado está en el servidor; aquí sólo se evita ofrecer lo que va a ser
   * negado. */
  const { puede } = useCapacidades();
  const puedeEditar = puede(CAP.producto);

  const [filtro, setFiltro] = useState<Filtro>('pendientes');
  const [sel, setSel] = useState<Vr | null>(null);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['venta-rapida-claves'],
    queryFn: async () => {
      const r: any = await api.getVentasRapidas(300);
      return (r?.data || []) as Vr[];
    },
  });

  const todas = useMemo(() => data || [], [data]);
  const pendientes = useMemo(() => todas.filter((v) => v.pendiente), [todas]);
  const lista = filtro === 'pendientes' ? pendientes : todas;

  /* Las que ya se timbraron con la genérica: el aviso que de verdad importa. */
  const timbradasGenericas = useMemo(
    () => pendientes.filter((v) => (v.timbrado || 0) > 0),
    [pendientes],
  );

  const guardado = (nombre: string) => {
    setSel(null);
    setMsg(`${nombre}: clave del SAT asignada.`);
    setError('');
    qc.invalidateQueries({ queryKey: ['venta-rapida-claves'] });
    /* El catálogo de productos muestra la misma clave: que no quede vieja. */
    qc.invalidateQueries({ queryKey: ['products'] });
    qc.invalidateQueries({ queryKey: ['catalogo-productos'] });
  };

  return (
    <div className="p-6 space-y-4 bg-white min-h-full">
      {/* ── Encabezado ── */}
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
            <Tag className="w-5 h-5 text-fuchsia-600" /> Venta rápida · claves del SAT
          </h1>
          <p className="text-sm text-gray-600 mt-1">
            Lo que se capturó en el mostrador con la clave genérica <b>{CLAVE_GENERICA}</b>,
            para ponerle la que describe lo que de verdad se vendió.
          </p>
        </div>
        <button onClick={() => refetch()} disabled={isFetching}
          className="shrink-0 inline-flex items-center gap-2 px-3 py-2 rounded-lg border text-sm
                     text-gray-700 hover:bg-gray-50 disabled:opacity-40">
          <RefreshCw className={`w-4 h-4 ${isFetching ? 'animate-spin' : ''}`} /> Actualizar
        </button>
      </div>

      {/* ── Pestañas ── */}
      <div className="flex flex-wrap gap-2">
        {([
          { id: 'pendientes' as Filtro, nombre: 'Pendientes', n: pendientes.length },
          { id: 'todas' as Filtro, nombre: 'Todas las ventas rápidas', n: todas.length },
        ]).map((p, i) => (
          <button key={p.id} onClick={() => { setFiltro(p.id); setMsg(''); setError(''); }}
            className={claseOpcion(i, filtro === p.id)}>
            {p.nombre}{p.n > 0 && <span className="ml-1.5 opacity-70">({p.n})</span>}
          </button>
        ))}
      </div>

      {msg && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-sm text-emerald-800 flex gap-2">
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" /> {msg}
        </div>
      )}
      {error && (
        <div className="bg-rose-50 border border-rose-200 rounded-lg p-3 text-sm text-rose-800 whitespace-pre-line flex gap-2">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {error}
        </div>
      )}

      {/* El aviso que no se puede guardar para después. */}
      {timbradasGenericas.length > 0 && (
        <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-sm text-amber-900 space-y-1">
          <p className="font-medium flex items-center gap-1.5">
            <FileText className="w-4 h-4" />
            {timbradasGenericas.length === 1
              ? 'Uno de estos ya salió timbrado con la clave genérica'
              : `${timbradasGenericas.length} de estos ya salieron timbrados con la clave genérica`}
          </p>
          <p className="text-xs">
            El renglón del CFDI guarda su propia clave, así que esas facturas se quedan como
            están: cambiar el producto <b>no</b> las corrige. Ponerle la clave buena sirve para
            que la <b>siguiente</b> salga bien.
          </p>
        </div>
      )}

      {/* ── Tabla ── */}
      {isLoading ? (
        <p className="text-sm text-gray-500">Cargando…</p>
      ) : lista.length === 0 ? (
        <div className="border rounded-lg p-8 text-center text-sm text-gray-500 space-y-1">
          {filtro === 'pendientes' ? (
            <>
              <p className="font-medium text-gray-700">No hay claves pendientes.</p>
              <p>Todo lo que se vendió de prisa ya tiene su clave del SAT.</p>
            </>
          ) : (
            <>
              <p className="font-medium text-gray-700">Todavía no hay ventas rápidas.</p>
              <p>
                Aparecen aquí solas: son los productos que el mostrador captura al vender algo
                que no estaba en el catálogo.
              </p>
            </>
          )}
        </div>
      ) : (
        <div className="border rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="px-3 py-2 text-left font-medium">SKU</th>
                <th className="px-3 py-2 text-left font-medium">Qué se vendió</th>
                <th className="px-3 py-2 text-left font-medium">Clave SAT</th>
                <th className="px-3 py-2 text-center font-medium">Unidad</th>
                <th className="px-3 py-2 text-right font-medium">Precio</th>
                <th className="px-3 py-2 text-left font-medium">Dónde se usó</th>
                <th className="px-3 py-2 text-center font-medium">Capturado</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {lista.map((v) => (
                <tr key={v.id} className={v.pendiente ? 'bg-amber-50/40' : ''}>
                  <td className="px-3 py-2 font-mono text-xs text-gray-600">{v.sku}</td>
                  <td className="px-3 py-2">{v.name}</td>
                  <td className="px-3 py-2">
                    {v.pendiente ? (
                      <span className="inline-flex items-center gap-1 font-mono text-xs px-1.5 py-0.5
                                       rounded bg-amber-200 text-amber-900">
                        {v.clave_sat} genérica
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-emerald-700">{v.clave_sat}</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center font-mono text-xs">{v.unit_code}</td>
                  <td className="px-3 py-2 text-right">{pesos(v.base_price)}</td>
                  <td className="px-3 py-2 text-xs text-gray-600">
                    {(v.facturado || 0) === 0 && (v.vendido_pos || 0) === 0 ? (
                      <span className="text-gray-400">sin usar</span>
                    ) : (
                      <span className="space-x-2">
                        {(v.timbrado || 0) > 0 && (
                          <span className="text-amber-800 font-medium">
                            {v.timbrado} timbrada{v.timbrado > 1 ? 's' : ''}
                          </span>
                        )}
                        {(v.facturado || 0) > (v.timbrado || 0) && (
                          <span>{(v.facturado || 0) - (v.timbrado || 0)} sin timbrar</span>
                        )}
                        {(v.vendido_pos || 0) > 0 && (
                          <span>{v.vendido_pos} ticket{v.vendido_pos > 1 ? 's' : ''}</span>
                        )}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-center text-xs text-gray-500">{dmy(v.created_at)}</td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => { setSel(v); setMsg(''); setError(''); }}
                      disabled={!puedeEditar}
                      title={puedeEditar ? '' : 'Hace falta permiso para administrar productos'}
                      className={`px-3 py-1.5 rounded text-xs font-medium disabled:opacity-40 ${
                        v.pendiente
                          ? 'bg-fuchsia-600 text-white hover:bg-fuchsia-700'
                          : 'border text-gray-700 hover:bg-gray-50'}`}>
                      {v.pendiente ? 'Ponerle clave' : 'Cambiar'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="text-xs text-gray-500 flex items-start gap-1.5">
        <Info className="w-3.5 h-3.5 mt-0.5 shrink-0" />
        Estos productos nacieron sin existencias a propósito: esa mercancía no entró por una
        compra capturada, así que inventarle una entrada dejaría el kardex cuadrado contra un
        documento que no existe. El día que se compre con factura, la compra la ingresa.
      </div>

      {sel && (
        <ModalClave
          vr={sel}
          onCerrar={() => setSel(null)}
          onGuardado={guardado}
          onError={(e) => { setError(e); setSel(null); }}
        />
      )}
    </div>
  );
}

/* ═════════════════════════ El modal de la clave ═══════════════════════════ */

function ModalClave({
  vr, onCerrar, onGuardado, onError,
}: {
  vr: Vr;
  onCerrar: () => void;
  onGuardado: (nombre: string) => void;
  onError: (e: string) => void;
}) {
  const [clave, setClave] = useState(vr.pendiente ? '' : vr.clave_sat);
  const [claveLabel, setClaveLabel] = useState('');
  const [unidad, setUnidad] = useState(vr.unit_code || 'H87');
  const [unidadLabel, setUnidadLabel] = useState('');
  const [nombre, setNombre] = useState(vr.name || '');
  const [guardando, setGuardando] = useState(false);
  const [err, setErr] = useState('');

  const puede = /^\d{8}$/.test(clave) && clave !== CLAVE_GENERICA && !!unidad.trim();

  const guardar = async () => {
    setGuardando(true); setErr('');
    try {
      await api.asignarClaveSatVentaRapida(vr.id, {
        claveSat: clave.trim(),
        unidadSat: unidad.trim().toUpperCase(),
        nombre: nombre.trim(),
      });
      onGuardado(vr.sku);
    } catch (e: any) {
      const m = e?.response?.data?.message || e?.message || 'No se pudo guardar.';
      /* El choque con un gemelo se lee mejor en la pantalla grande: es una
         decisión (renombrar o usar el otro), no un dato que falte en el modal. */
      if (/ya existe/i.test(m)) onError(m); else setErr(m);
    } finally { setGuardando(false); }
  };

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg shadow-2xl w-full max-w-lg max-h-[92vh] overflow-y-auto">
        <div className="p-5 border-b">
          <h3 className="font-bold text-gray-900">Clave del SAT para {vr.sku}</h3>
          <p className="text-xs text-gray-500">Capturado en el mostrador el {dmy(vr.created_at)}</p>
        </div>

        <div className="p-5 space-y-4">
          {(vr.timbrado || 0) > 0 && (
            <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900">
              Este producto ya salió en <b>{vr.timbrado}</b> factura
              {vr.timbrado > 1 ? 's' : ''} <b>timbrada{vr.timbrado > 1 ? 's' : ''}</b> con la clave{' '}
              <span className="font-mono">{vr.clave_sat}</span>. Esas facturas se quedan como
              están —el CFDI guarda su propia clave—; esto compone de aquí en adelante.
            </div>
          )}

          <label className="block">
            <span className="text-xs text-gray-600">Qué se vendió</span>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)}
              maxLength={255} className="input w-full" />
            <span className="text-[11px] text-gray-500">
              Se puede corregir: en el mostrador se escribe de prisa. Es la descripción que va
              en el CFDI.
            </span>
          </label>

          <SATPicker
            label="Clave Producto/Servicio *"
            type="prodserv"
            placeholder="Busca por palabra: tornillo, asesoría, refresco…"
            value={clave}
            valueLabel={claveLabel}
            onChange={(k, l) => { setClave(k); setClaveLabel(l); }}
          />

          <SATPicker
            label="Clave Unidad *"
            type="unidad"
            placeholder="H87 (pieza), KGM, ACT, …"
            value={unidad}
            valueLabel={unidadLabel}
            onChange={(k, l) => { setUnidad(k); setUnidadLabel(l); }}
          />

          {clave === CLAVE_GENERICA && (
            <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2">
              {CLAVE_GENERICA} es justamente la que hay que cambiar: significa «no existe en el
              catálogo». Busca la que describe lo que se vendió.
            </p>
          )}

          {err && (
            <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2
                          whitespace-pre-line">{err}</p>
          )}

          <div className="flex justify-end gap-2">
            <button onClick={onCerrar} className="px-3 py-2 text-sm text-gray-600 hover:text-gray-800">
              Cancelar
            </button>
            <button onClick={guardar} disabled={!puede || guardando}
              className="px-4 py-2 text-sm bg-fuchsia-600 text-white rounded-lg hover:bg-fuchsia-700
                         disabled:opacity-40">
              {guardando ? 'Guardando…' : 'Guardar la clave'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default ClavesVentaRapidaPage;
