/**
 * ENERGÍA — fase 3 del motor de producción.
 *
 * EL PROBLEMA QUE RESUELVE
 * Ninguna fuente de energía se compra en la unidad en que se consume. El gas LP
 * se compra por litro y se quema como calor; la luz se compra en kWh pero lleva
 * un segundo cargo que no depende de lo que produces. Por eso una empresa
 * pequeña no puede contestar si le conviene el gas o la luz: compra litros y
 * paga kilowatts.
 *
 * TRES REGLAS QUE NO SE NEGOCIAN
 *
 *  · El cargo por DEMANDA no se reparte por consumo. Es el costo de tener la
 *    máquina conectada, no de usarla.
 *  · Una factura del 15 al 15 se prorratea por días entre los dos meses.
 *  · La diferencia entre lo estimado y la factura NO se reparte sola: el motor
 *    la enseña y una persona decide, con nombre y fecha.
 *
 * LOS VALORES FÍSICOS SE SUGIEREN, NO SE SIEMBRAN
 * La mezcla del LP cambia con la estación y la humedad de la leña lo cambia
 * todo. Poner esos números como si fueran de la empresa sería meter en un
 * cálculo que decide precios datos que nadie confirmó.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Zap, Plus, Trash2, Loader2, Flame, Info, AlertTriangle,
  Scale, Calendar, Scissors,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { leerNumero } from '@/utils/captura';
import { claseOpcion } from '@/utils/coloresOpciones';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { SoloConsulta } from '@/components/SoloConsulta';
import CampoFecha from '@/components/CampoFecha';
import { CAP, useCapacidades } from '@/utils/capacidades';

const TABS = ['Fuentes', 'Comparar', 'Facturas', 'Conciliar'] as const;
/* Comparar, Facturas y Conciliar son pesos: las ve quien tiene «ver costos». */
const SOLO_CON_COSTOS: Tab[] = ['Comparar', 'Facturas', 'Conciliar'];
type Tab = (typeof TABS)[number];

export function EnergiaPage() {
  const [tab, setTab] = useState<Tab>('Fuentes');
  const { puede } = useCapacidades();
  const verCostos = puede(CAP.prodCostos);
  const ve = (t: Tab) => verCostos || !SOLO_CON_COSTOS.includes(t);

  return (
    <div className="p-4 max-w-6xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <Zap className="w-6 h-6 text-amber-500" />
        <h1 className="text-xl font-semibold">Energía</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Ninguna fuente se compra en la unidad en que se consume: el gas se compra por
        litro y se quema como calor. Aquí se convierte todo a kWh para poder
        compararlo y repartirlo a lo que se fabrica.
      </p>
      <EnlacesRelacionados a={['recursos', 'recetas']} className="mb-4" />
      <SoloConsulta cap="produccion:catalogos" para="capturar fuentes de energía" className="mb-4" />

      <div className="flex gap-1 mb-3">
        {TABS.filter(ve).map((t, i) => (
          <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Fuentes' && <Fuentes />}
      {tab === 'Comparar' && ve(tab) && <Comparar />}
      {tab === 'Facturas' && ve(tab) && <Facturas />}
      {tab === 'Conciliar' && ve(tab) && <Conciliar />}
    </div>
  );
}

// ===========================================================================

function Fuentes() {
  const verCostos = useCapacidades().puede(CAP.prodCostos);
  const { data, refetch } = useQuery({
    queryKey: ['fuentes-energia'], queryFn: () => api.fuentesEnergia(),
  });
  const { data: refs } = useQuery({
    queryKey: ['referencias-energia'], queryFn: () => api.referenciasEnergia(),
    staleTime: 1000 * 60 * 60,
  });
  const { data: unid } = useQuery({
    queryKey: ['unidades-catalogo'], queryFn: () => api.unidadesCatalogo(),
    staleTime: 1000 * 60 * 60,
  });

  const [f, setF] = useState<any>({
    codigo: '', nombre: '', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
    densidadKgPorUnidad: '', poderCalorificoMjKg: '', kwhPorUnidad: '',
    tieneCargoDemanda: false, fuenteDato: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [precio, setPrecio] = useState<any>(null);

  const fuentes: any[] = data?.data || [];
  const referencias: any[] = refs?.data?.fuentes || [];
  const unidades = (unid?.data?.magnitudes || []).flatMap((m: any) => m.unidades);

  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));
  const densidad = leerNumero(f.densidadKgPorUnidad);
  const poder = leerNumero(f.poderCalorificoMjKg);

  function usarReferencia(r: any) {
    setF({
      codigo: r.codigo, nombre: r.nombre, tipo: r.tipo,
      unidadCompra: r.unidadCompra,
      densidadKgPorUnidad: r.densidadKgPorUnidad || '',
      poderCalorificoMjKg: r.poderCalorificoMjKg || '',
      kwhPorUnidad: r.kwhPorUnidad || '',
      tieneCargoDemanda: r.tieneCargoDemanda === true,
      fuenteDato: '',
    });
  }

  async function guardar() {
    if (!f.codigo.trim() || !f.nombre.trim()) {
      avisar('Hacen falta el código y el nombre.'); return;
    }
    setGuardando(true);
    try {
      await api.guardarFuenteEnergia({
        ...f, codigo: f.codigo.trim(), nombre: f.nombre.trim(),
        densidadKgPorUnidad: f.densidadKgPorUnidad || null,
        poderCalorificoMjKg: f.poderCalorificoMjKg || null,
        kwhPorUnidad: f.kwhPorUnidad || null,
      });
      setF({
        codigo: '', nombre: '', tipo: 'COMBUSTIBLE', unidadCompra: 'LTR',
        densidadKgPorUnidad: '', poderCalorificoMjKg: '', kwhPorUnidad: '',
        tieneCargoDemanda: false, fuenteDato: '',
      });
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className="bg-amber-50 border border-amber-300 rounded-lg p-3 text-sm text-amber-900">
        <AlertTriangle className="w-4 h-4 inline mr-1" />
        {refs?.data?.aviso || 'Los valores físicos son de referencia: confírmalos con '
          + 'tu proveedor antes de costear con ellos.'}
      </div>

      {referencias.length > 0 && (
        <div className="bg-white border rounded-lg p-3">
          <h3 className="font-medium text-sm mb-2">Partir de una referencia</h3>
          <div className="flex flex-wrap gap-2">
            {referencias.map((r) => (
              <button key={r.codigo} onClick={() => usarReferencia(r)}
                      title={r.nota}
                      className="text-xs border rounded px-2 py-1 hover:bg-blue-50">
                {r.nombre}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="bg-white border rounded-lg p-3">
        <h3 className="font-medium text-sm mb-2">Agregar fuente</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
          <div>
            <label className="block text-xs font-medium mb-1">Código</label>
            <input value={f.codigo} onChange={(e) => set('codigo', e.target.value)}
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Nombre</label>
            <input value={f.nombre} onChange={(e) => set('nombre', e.target.value)}
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Tipo</label>
            <select value={f.tipo} onChange={(e) => set('tipo', e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="ELECTRICA">Eléctrica</option>
              <option value="COMBUSTIBLE">Combustible</option>
              <option value="GENERADA">Generada (vapor, aire)</option>
              <option value="AGUA">Agua de proceso</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Se compra por</label>
            <select value={f.unidadCompra} onChange={(e) => set('unidadCompra', e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              {unidades.map((u: any) => (
                <option key={u.codigo} value={u.codigo}>{u.nombre} ({u.codigo})</option>
              ))}
            </select>
          </div>
        </div>

        {f.tipo === 'COMBUSTIBLE' && (
          <div className="mt-3 pt-3 border-t">
            <h4 className="text-xs font-medium mb-2 flex items-center gap-1">
              <Flame className="w-3.5 h-3.5" /> Cuánta energía trae
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium mb-1">
                  Densidad (kg por unidad)
                </label>
                <input value={f.densidadKgPorUnidad}
                       onChange={(e) => set('densidadKgPorUnidad', e.target.value)}
                       placeholder="0.54" inputMode="decimal"
                       className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  Poder calorífico (MJ/kg)
                </label>
                <input value={f.poderCalorificoMjKg}
                       onChange={(e) => set('poderCalorificoMjKg', e.target.value)}
                       placeholder="46.1" inputMode="decimal"
                       className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">
                  o kWh por unidad <span className="text-gray-500 font-normal">(directo)</span>
                </label>
                <input value={f.kwhPorUnidad}
                       onChange={(e) => set('kwhPorUnidad', e.target.value)}
                       placeholder="6.915" inputMode="decimal"
                       className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              </div>
            </div>
            {densidad && poder ? (
              <p className="text-xs text-green-800 mt-2 font-mono">
                {f.densidadKgPorUnidad} × {f.poderCalorificoMjKg} / 3.6 ={' '}
                <strong>{(densidad * poder / 3.6).toFixed(4)} kWh</strong>{' '}
                por {f.unidadCompra}
              </p>
            ) : null}
          </div>
        )}

        {f.tipo === 'ELECTRICA' && (
          <label className="text-xs flex items-center gap-1 mt-3">
            <input type="checkbox" checked={f.tieneCargoDemanda}
                   onChange={(e) => set('tieneCargoDemanda', e.target.checked)} />
            Lleva cargo por demanda (kW contratados)
          </label>
        )}

        <div className="mt-2">
          <label className="block text-xs font-medium mb-1">
            De dónde salen estos números
          </label>
          <input value={f.fuenteDato} onChange={(e) => set('fuenteDato', e.target.value)}
                 placeholder="Ficha técnica del proveedor, octubre 2026"
                 className="w-full border rounded px-2 py-1.5 text-sm" />
        </div>

        <div className="flex justify-end mt-3">
          <button onClick={guardar} disabled={guardando}
                  className="inline-flex items-center gap-1 bg-blue-600 text-white
                             px-3 py-1.5 rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Agregar
          </button>
        </div>
      </div>

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">
          Fuentes ({fuentes.length})
        </h3>
        {fuentes.length === 0 ? (
          <p className="px-3 py-6 text-sm text-gray-500">Ninguna todavía.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr>
                <th className="text-left px-3 py-2">Fuente</th>
                <th className="text-left px-3 py-2">Se compra por</th>
                <th className="text-right px-3 py-2">kWh por unidad</th>
                <th className="text-right px-3 py-2">Precio</th>
                <th className="text-right px-3 py-2">$/kWh</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {fuentes.map((x) => (
                <tr key={x.id} className="border-t">
                  <td className="px-3 py-2">
                    {x.nombre}
                    <span className="text-xs text-gray-500 block">
                      {x.codigo} · {x.tipo.toLowerCase()}
                      {x.tieneCargoDemanda && ' · con demanda'}
                    </span>
                  </td>
                  <td className="px-3 py-2 text-gray-600 text-xs">{x.unidadNombre}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    {x.kwhPorUnidad ? Number(x.kwhPorUnidad).toFixed(4) : '—'}
                    {x.comoSeSaca && x.comoSeSaca !== 'capturado' && (
                      <span className="text-xs text-gray-500 block font-normal">
                        {x.comoSeSaca}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {!verCostos ? '—' : x.tarifa ? (
                      <>
                        ${Number(x.tarifa.precioUnidad).toFixed(4)}
                        {x.tarifa.cargoDemandaKw && (
                          <span className="text-xs text-gray-500 block font-normal">
                            + ${Number(x.tarifa.cargoDemandaKw).toFixed(2)}/kW
                          </span>
                        )}
                        {x.tarifa.provisional && (
                          <span className="text-xs text-amber-700 block font-normal">
                            provisional
                          </span>
                        )}
                      </>
                    ) : <span className="text-amber-700 text-xs">sin precio</span>}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {x.tarifa?.costoPorKwh
                      ? `$${Number(x.tarifa.costoPorKwh).toFixed(4)}` : '—'}
                  </td>
                  <td className="px-3 py-2 text-right">
                    {verCostos && (
                      <button onClick={() => setPrecio(x)} className="text-blue-600 text-xs">
                        Precio
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      {precio && (
        <PrecioFuente fuente={precio}
                      cerrar={() => { setPrecio(null); refetch(); }} />
      )}
    </div>
  );
}

// ===========================================================================

function PrecioFuente({ fuente, cerrar }: any) {
  const [precioUnidad, setPrecioUnidad] = useState('');
  const [cargoDemandaKw, setCargoDemandaKw] = useState('');
  const [provisional, setProvisional] = useState(false);
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);

  async function guardar() {
    if (!precioUnidad || Number(precioUnidad) <= 0) {
      avisar('El precio tiene que ser mayor que cero.'); return;
    }
    setGuardando(true);
    try {
      await api.guardarTarifaEnergia(fuente.id, {
        precioUnidad, cargoDemandaKw: cargoDemandaKw || null,
        provisional, nota: nota || null,
      });
      cerrar();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  const kwh = fuente.kwhPorUnidad ? Number(fuente.kwhPorUnidad) : null;

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-lg w-full p-4">
        <h2 className="font-medium mb-1">Precio — {fuente.nombre}</h2>
        <p className="text-xs text-gray-500 mb-3">
          Se compra por {fuente.unidadNombre}
        </p>

        <div className="space-y-3">
          <div>
            <label className="block text-sm font-medium mb-1">
              Precio por {fuente.unidadCompra}
            </label>
            <input value={precioUnidad} onChange={(e) => setPrecioUnidad(e.target.value)}
                   placeholder="14.50" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            {kwh && precioUnidad && Number(precioUnidad) > 0 && (
              <p className="text-xs text-green-800 mt-1">
                Sale a <strong>${(Number(precioUnidad) / kwh).toFixed(6)} por kWh</strong>
              </p>
            )}
          </div>

          {fuente.tieneCargoDemanda && (
            <div>
              <label className="block text-sm font-medium mb-1">
                Cargo por kW de demanda
              </label>
              <input value={cargoDemandaKw}
                     onChange={(e) => setCargoDemandaKw(e.target.value)}
                     placeholder="95.00" inputMode="decimal"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              <p className="text-xs text-gray-500 mt-1">
                Este cargo <strong>no se reparte por consumo</strong>: es el costo de
                tener la máquina conectada, no de usarla. Va por capacidad instalada y
                horas normales.
              </p>
            </div>
          )}

          <label className="text-xs flex items-center gap-1">
            <input type="checkbox" checked={provisional}
                   onChange={(e) => setProvisional(e.target.checked)} />
            Provisional (para costear antes de que llegue el recibo)
          </label>

          <div>
            <label className="block text-sm font-medium mb-1">Nota</label>
            <input value={nota} onChange={(e) => setNota(e.target.value)}
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
        </div>

        <p className="text-xs text-gray-600 mt-3">
          Guardar cierra el precio anterior en vez de pisarlo.
        </p>

        <div className="flex justify-end gap-2 mt-3">
          <button onClick={cerrar} className="px-3 py-1.5 border rounded text-sm">
            Cancelar
          </button>
          <button onClick={guardar} disabled={guardando}
                  className="px-3 py-1.5 bg-blue-600 text-white rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Guardar'}
          </button>
        </div>
      </div>
    </div>
  );
}

// ===========================================================================

function Comparar() {
  const { data } = useQuery({
    queryKey: ['comparar-energia'], queryFn: () => api.compararFuentesEnergia(),
  });

  const comp: any[] = data?.data?.comparacion || [];
  const sinPrecio: string[] = data?.data?.sinPrecio || [];
  const sinEnergia: string[] = data?.data?.sinEnergia || [];

  return (
    <div className="space-y-3">
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-900">
        <Scale className="w-4 h-4 inline mr-1" />
        <strong>Ésta es la comparación que ninguna empresa pequeña tiene a la mano</strong>,
        porque compra litros y paga kilowatts. Con las fuentes convertidas a kWh se puede
        decidir si conviene el gas o la luz — y eso es una decisión de negocio, no de
        contabilidad.
      </div>

      {comp.length === 0 ? (
        <div className="bg-white border rounded-lg p-6 text-sm text-gray-500">
          Todavía no hay fuentes con precio y energía capturados.
        </div>
      ) : (
        <div className="bg-white border rounded-lg">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr>
                <th className="text-left px-3 py-2">Fuente</th>
                <th className="text-right px-3 py-2">Precio</th>
                <th className="text-right px-3 py-2">kWh por unidad</th>
                <th className="text-right px-3 py-2">Costo por kWh</th>
                <th className="text-right px-3 py-2">Veces la más barata</th>
              </tr>
            </thead>
            <tbody>
              {comp.map((x, i) => (
                <tr key={x.codigo} className={`border-t ${i === 0 ? 'bg-green-50' : ''}`}>
                  <td className="px-3 py-2">
                    {x.nombre}
                    <span className="text-xs text-gray-500 block">{x.codigo}</span>
                    {i === 0 && (
                      <span className="text-xs text-green-700">la más barata</span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    ${Number(x.precioUnidad).toFixed(4)}
                    <span className="text-xs text-gray-500">/{x.unidadCompra}</span>
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {Number(x.kwhPorUnidad).toFixed(4)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono font-medium">
                    ${Number(x.costoPorKwh).toFixed(6)}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">
                    {Number(x.vecesLaMasBarata).toFixed(4)}×
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {(sinPrecio.length > 0 || sinEnergia.length > 0) && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 inline mr-1" />
          Fuera de la comparación:
          <ul className="mt-1 space-y-0.5 text-xs">
            {sinPrecio.map((s) => <li key={s}>{s} — falta capturar el precio</li>)}
            {sinEnergia.map((s) => (
              <li key={s}>{s} — falta decir cuánta energía trae</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// ===========================================================================

function Facturas() {
  const { data: fu } = useQuery({
    queryKey: ['fuentes-energia'], queryFn: () => api.fuentesEnergia(),
  });
  const { data, refetch } = useQuery({
    queryKey: ['consumos-energia'], queryFn: () => api.consumosEnergia(),
  });

  const [f, setF] = useState<any>({
    fuenteId: '', periodoDesde: '', periodoHasta: '', cantidad: '',
    importeEnergia: '', demandaKw: '', importeDemanda: '', otrosCargos: '',
    folio: '', cfdiUuid: '',
  });
  const [guardando, setGuardando] = useState(false);

  const fuentes: any[] = fu?.data || [];
  const facturas: any[] = data?.data || [];
  const elegida = fuentes.find((x) => x.id === f.fuenteId);

  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));

  async function guardar() {
    if (!f.fuenteId) { avisar('Elige la fuente.'); return; }
    if (!f.periodoDesde || !f.periodoHasta) {
      avisar('Hacen falta las fechas reales del periodo.'); return;
    }
    if (!f.cantidad) { avisar('¿Cuánto facturaron?'); return; }
    setGuardando(true);
    try {
      await api.guardarConsumoEnergia({
        ...f,
        demandaKw: f.demandaKw || null,
        importeDemanda: f.importeDemanda || 0,
        otrosCargos: f.otrosCargos || 0,
      });
      setF({
        fuenteId: f.fuenteId, periodoDesde: '', periodoHasta: '', cantidad: '',
        importeEnergia: '', demandaKw: '', importeDemanda: '', otrosCargos: '',
        folio: '', cfdiUuid: '',
      });
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  async function borrar(x: any) {
    if (!(await confirmar(`¿Borro la factura del ${x.periodoDesde} al ${x.periodoHasta}?`))) return;
    try { await api.borrarConsumoEnergia(x.id); refetch(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo borrar.'); }
  }

  const n = (x: any, d = 2) => Number(x || 0).toLocaleString('es-MX',
    { minimumFractionDigits: d, maximumFractionDigits: d });

  return (
    <div className="space-y-3">
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-900">
        <Calendar className="w-4 h-4 inline mr-1" />
        Captura las fechas <strong>reales</strong> del periodo, no el mes en que llegó
        el recibo. CFE factura del 15 al 15 y el costo de producción es mensual: el
        motor reparte la factura entre los dos meses <strong>por días</strong>.
      </div>

      <div className="bg-white border rounded-lg p-3">
        <h3 className="font-medium text-sm mb-2">Capturar factura</h3>
        <div className="grid grid-cols-1 md:grid-cols-4 gap-2">
          <div>
            <label className="block text-xs font-medium mb-1">Fuente</label>
            <select value={f.fuenteId} onChange={(e) => set('fuenteId', e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— elige —</option>
              {fuentes.map((x) => (
                <option key={x.id} value={x.id}>{x.codigo} — {x.nombre}</option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="factura-del" className="block text-xs font-medium mb-1">Del</label>
            <CampoFecha id="factura-del" value={f.periodoDesde}
                        onChange={(iso) => set('periodoDesde', iso)} />
          </div>
          <div>
            <label htmlFor="factura-al" className="block text-xs font-medium mb-1">Al</label>
            <CampoFecha id="factura-al" value={f.periodoHasta}
                        onChange={(iso) => set('periodoHasta', iso)} />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Cantidad {elegida && <span className="text-gray-500 font-normal">
                ({elegida.unidadCompra})</span>}
            </label>
            <input value={f.cantidad} onChange={(e) => set('cantidad', e.target.value)}
                   placeholder="4200" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 mt-2">
          <div>
            <label className="block text-xs font-medium mb-1">Importe de energía</label>
            <input value={f.importeEnergia}
                   onChange={(e) => set('importeEnergia', e.target.value)}
                   placeholder="10290.00" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
          {elegida?.tieneCargoDemanda && (
            <>
              <div>
                <label className="block text-xs font-medium mb-1">kW de demanda</label>
                <input value={f.demandaKw} onChange={(e) => set('demandaKw', e.target.value)}
                       placeholder="38" inputMode="decimal"
                       className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">Importe de demanda</label>
                <input value={f.importeDemanda}
                       onChange={(e) => set('importeDemanda', e.target.value)}
                       placeholder="3610.00" inputMode="decimal"
                       className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              </div>
            </>
          )}
          <div>
            <label className="block text-xs font-medium mb-1">Otros cargos</label>
            <input value={f.otrosCargos} onChange={(e) => set('otrosCargos', e.target.value)}
                   inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 mt-2">
          <div>
            <label className="block text-xs font-medium mb-1">Folio</label>
            <input value={f.folio} onChange={(e) => set('folio', e.target.value)}
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              UUID del CFDI <span className="text-gray-500 font-normal">(opcional)</span>
            </label>
            <input value={f.cfdiUuid} onChange={(e) => set('cfdiUuid', e.target.value)}
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono text-xs" />
          </div>
        </div>

        {f.importeDemanda && Number(f.importeDemanda) > 0 && !f.demandaKw && (
          <p className="text-xs text-amber-700 mt-2">
            Hay cargo por demanda: hacen falta los kW. Sin ellos no se puede repartir
            por capacidad instalada y acabaría yéndose por consumo, que es lo que
            distorsiona el costo del lote.
          </p>
        )}

        <div className="flex justify-end mt-3">
          <button onClick={guardar} disabled={guardando}
                  className="inline-flex items-center gap-1 bg-blue-600 text-white
                             px-3 py-1.5 rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Guardar
          </button>
        </div>
      </div>

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">
          Facturas ({facturas.length})
        </h3>
        {facturas.length === 0 ? (
          <p className="px-3 py-6 text-sm text-gray-500">Ninguna todavía.</p>
        ) : (
          <div className="divide-y">
            {facturas.map((x) => (
              <div key={x.id} className="px-3 py-2">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="text-sm">
                    <span className="font-medium">{x.fuente}</span>
                    <span className="text-gray-500 ml-2">
                      {x.periodoDesde} al {x.periodoHasta}
                    </span>
                    {x.folio && (
                      <span className="text-xs text-gray-400 ml-2">#{x.folio}</span>
                    )}
                    <div className="text-xs text-gray-600 mt-0.5">
                      {n(x.cantidad, 0)} {x.unidadCompra} · ${n(x.importeTotal)}
                      {Number(x.importeDemanda) > 0 && (
                        <span className="text-amber-700">
                          {' '}· demanda ${n(x.importeDemanda)} ({x.demandaPct}%)
                        </span>
                      )}
                    </div>
                  </div>
                  <button onClick={() => borrar(x)} className="text-red-600">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {x.cruzaMeses && (
                  <div className="mt-1.5 bg-blue-50 rounded px-2 py-1.5 text-xs">
                    <Scissors className="w-3 h-3 inline mr-1 text-blue-700" />
                    <span className="text-blue-900">Repartida por días:</span>
                    <span className="ml-1">
                      {x.meses.map((m: any, i: number) => (
                        <span key={i} className="ml-2 font-mono">
                          {String(m.mes).padStart(2, '0')}/{m.anio}: {m.dias}d ·{' '}
                          ${n(m.importe)}
                        </span>
                      ))}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

// ===========================================================================

function Conciliar() {
  const hoy = new Date();
  const { data: fu } = useQuery({
    queryKey: ['fuentes-energia'], queryFn: () => api.fuentesEnergia(),
  });
  const [fuenteId, setFuenteId] = useState('');
  const [anio, setAnio] = useState(String(hoy.getFullYear()));
  const [mes, setMes] = useState(String(hoy.getMonth() + 1));
  const [rep, setRep] = useState({ aIndirectos: '', aGasto: '', aOciosa: '' });
  const [nota, setNota] = useState('');
  const [guardando, setGuardando] = useState(false);

  const fuentes: any[] = fu?.data || [];

  const { data, refetch, isFetching } = useQuery({
    queryKey: ['conciliacion-energia', fuenteId, anio, mes],
    queryFn: () => api.conciliacionEnergia(fuenteId, Number(anio), Number(mes)),
    enabled: !!fuenteId,
  });

  const c = data?.data;
  const dif = c ? Number(c.diferencia) : 0;
  const partes = [rep.aIndirectos, rep.aGasto, rep.aOciosa].map(leerNumero);
  const ilegible = partes.includes(null);
  const falta = dif - partes.reduce<number>((a, p) => a + (p ?? 0), 0);
  const cuadra = !ilegible && Math.abs(falta) < 0.000002;

  async function decidir() {
    setGuardando(true);
    try {
      await api.decidirConciliacionEnergia(fuenteId, {
        anio: Number(anio), mes: Number(mes),
        aIndirectos: rep.aIndirectos || '0',
        aGasto: rep.aGasto || '0',
        aOciosa: rep.aOciosa || '0',
        nota: nota || null,
      });
      avisar('Reparto guardado, con tu nombre y la fecha.');
      setRep({ aIndirectos: '', aGasto: '', aOciosa: '' });
      setNota('');
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  const n = (x: any, d = 2) => Number(x || 0).toLocaleString('es-MX',
    { minimumFractionDigits: d, maximumFractionDigits: d });

  return (
    <div className="space-y-3">
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-900">
        <Info className="w-4 h-4 inline mr-1" />
        La suma de lo estimado <strong>nunca</strong> da la factura: la diferencia es
        alumbrado, oficina, aire acondicionado, compresor en vacío y máquinas prendidas
        sin producir. <strong>El motor no la reparte solo</strong> — un 26% repartido a
        ciegas infla el costo de todo lo que se fabricó ese mes, y la parte de oficina
        no puede entrar al inventario por más que se quiera.
      </div>

      <div className="bg-white border rounded-lg p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[200px]">
            <label className="block text-xs font-medium mb-1">Fuente</label>
            <select value={fuenteId} onChange={(e) => setFuenteId(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— elige —</option>
              {fuentes.map((x) => (
                <option key={x.id} value={x.id}>{x.codigo} — {x.nombre}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Mes</label>
            <select value={mes} onChange={(e) => setMes(e.target.value)}
                    className="border rounded px-2 py-1.5 text-sm">
              {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                <option key={m} value={m}>{String(m).padStart(2, '0')}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Año</label>
            <input value={anio} onChange={(e) => setAnio(e.target.value)}
                   inputMode="numeric"
                   className="w-24 border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
          {isFetching && <Loader2 className="w-4 h-4 animate-spin text-gray-400 mb-2" />}
        </div>
      </div>

      {c && (
        <>
          <div className="bg-white border rounded-lg p-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-center">
              <div>
                <div className="text-xs text-gray-500">Estimado por las máquinas</div>
                <div className="text-2xl font-mono">{n(c.estimado)} <span className="text-sm">kWh</span></div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Facturado (prorrateado al mes)</div>
                <div className="text-2xl font-mono">{n(c.facturado)} <span className="text-sm">kWh</span></div>
              </div>
              <div>
                <div className="text-xs text-gray-500">Diferencia</div>
                <div className={`text-2xl font-mono ${dif < 0 ? 'text-red-800' : 'text-amber-800'}`}>
                  {n(c.diferencia)} <span className="text-sm">kWh</span>
                </div>
                {c.factor && (
                  <div className="text-xs text-gray-500">
                    factor {Number(c.factor).toFixed(4)}
                    {dif > 0 && (
                      <> · {c.diferenciaPctSobreEstimado}% más de lo estimado,
                        {' '}{c.diferenciaPctSobreFactura}% de la factura</>
                    )}
                  </div>
                )}
              </div>
            </div>

            <p className={`text-sm mt-3 p-2 rounded border flex items-start gap-2 ${
              dif < 0 ? 'bg-red-50 border-red-200 text-red-900'
                      : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {c.aviso}
            </p>

            {c.guardada?.decididaAt && (
              <p className="text-xs text-green-800 mt-2">
                Repartida el {c.guardada.decididaAt}
                {c.guardada.decididaPor && ` por ${c.guardada.decididaPor}`}
                {c.guardada.nota && ` — ${c.guardada.nota}`}
              </p>
            )}
          </div>

          {c.estimadoPorRecurso.length > 0 && (
            <div className="bg-white border rounded-lg">
              <h3 className="font-medium text-sm px-3 py-2 border-b">
                De dónde sale el estimado
              </h3>
              <table className="w-full text-sm">
                <tbody>
                  {c.estimadoPorRecurso.map((x: any, i: number) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-2">
                        {x.recurso}
                        <span className="text-xs text-gray-500 block font-mono">{x.base}</span>
                        {x.aviso && (
                          <span className="text-xs text-amber-700 block">{x.aviso}</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono whitespace-nowrap">
                        {x.kwh ? `${n(x.kwh)} kWh` : <span className="text-gray-400">—</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {c.facturas.length > 0 && (
            <div className="bg-white border rounded-lg">
              <h3 className="font-medium text-sm px-3 py-2 border-b">
                Facturas que tocan el mes
              </h3>
              <table className="w-full text-sm">
                <tbody>
                  {c.facturas.map((x: any, i: number) => (
                    <tr key={i} className="border-t">
                      <td className="px-3 py-2">
                        {x.periodo}
                        {x.prorrateada && (
                          <span className="text-xs text-blue-700 block">
                            prorrateada: {x.diasEnElMes} días caen en este mes
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-xs">
                        {n(x.cantidadDelMes)} de {n(x.cantidadTotal)}
                      </td>
                      <td className="px-3 py-2 text-right font-mono">
                        ${n(x.importeDelMes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {dif > 0 && (
            <div className="bg-white border rounded-lg p-3">
              <h3 className="font-medium text-sm mb-1">Cómo se parte la diferencia</h3>
              <p className="text-xs text-gray-600 mb-3">
                Las tres partes tienen que sumar {n(c.diferencia)} kWh. Lo que va al{' '}
                <strong>gasto</strong> no entra al inventario, y lo de{' '}
                <strong>capacidad ociosa</strong> va al resultado del periodo.
              </p>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                {([
                  ['aIndirectos', 'Indirectos de planta', 'Alumbrado de nave, servicios'],
                  ['aGasto', 'Gasto del periodo', 'Oficina, ventas — NO al inventario'],
                  ['aOciosa', 'Capacidad ociosa', 'Prendido sin producir'],
                ] as Array<[keyof typeof rep, string, string]>).map(([k, etiqueta, ayuda]) => (
                  <div key={k}>
                    <label className="block text-xs font-medium mb-1">{etiqueta}</label>
                    <input value={rep[k]}
                           onChange={(e) => setRep({ ...rep, [k]: e.target.value })}
                           placeholder="0" inputMode="decimal"
                           className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
                    <p className="text-xs text-gray-500 mt-0.5">{ayuda}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 mt-3">
                <span className={`text-sm font-mono ${
                  cuadra ? 'text-green-800' : 'text-amber-800'}`}>
                  {cuadra ? '✓ cuadra'
                    : ilegible ? 'hay una cifra que no se puede leer: va sin comas'
                    : falta > 0 ? `faltan ${n(falta, 6)} kWh por colocar`
                    : `sobran ${n(-falta, 6)} kWh`}
                </span>
                <div className="flex gap-2">
                  <button
                    onClick={() => setRep({
                      aIndirectos: (dif * 0.5).toFixed(6),
                      aGasto: (dif * 0.3).toFixed(6),
                      aOciosa: (dif * 0.2).toFixed(6),
                    })}
                    className="text-xs border rounded px-2 py-1">
                    Sugerir 50/30/20
                  </button>
                  <button onClick={decidir}
                          disabled={guardando || !cuadra}
                          className="inline-flex items-center gap-1 bg-blue-600 text-white
                                     px-3 py-1.5 rounded text-sm disabled:opacity-50">
                    {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                    Guardar el reparto
                  </button>
                </div>
              </div>

              <div className="mt-2">
                <label className="block text-xs font-medium mb-1">
                  Por qué se parte así
                </label>
                <input value={nota} onChange={(e) => setNota(e.target.value)}
                       placeholder="La nave tiene 40 lámparas y la oficina 6"
                       className="w-full border rounded px-2 py-1.5 text-sm" />
              </div>

              <p className="text-xs text-gray-500 mt-2">
                El 50/30/20 es sólo un punto de partida, no una recomendación: la
                proporción real depende de la nave. Cámbiala y deja escrito de dónde
                sale.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default EnergiaPage;
