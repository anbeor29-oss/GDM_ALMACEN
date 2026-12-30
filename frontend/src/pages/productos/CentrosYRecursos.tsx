/**
 * CENTROS DE COSTO Y RECURSOS — fase 3 del motor de producción.
 *
 * QUÉ SE CAPTURA AQUÍ
 * Dónde se trabaja (centros) y con qué (máquinas, gente, moldes), más lo que
 * cuesta una hora de cada uno. Con eso el costo deja de ser sólo materiales.
 *
 * LA IDEA QUE SOSTIENE TODO: CAPACIDAD NORMAL
 * Si una máquina puede dar 160 horas al mes y trabajó 40, dividir su costo
 * entre 40 cuadruplica el costo de cada pieza y mete el precio de estar parada
 * dentro del inventario. Al vender esas piezas, el margen miente. Por eso se
 * divide entre las NORMALES y lo que no se absorbe va al resultado del mes,
 * donde se ve.
 *
 * LA TARIFA NO ES EL SALARIO
 * Un operario de $60 la hora cuesta más de $60: lleva aguinaldo, vacaciones,
 * prima, IMSS e INFONAVIT. Ese factor se captura aparte y se ve de qué está
 * hecha la cifra.
 */
import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Factory, Plus, Trash2, Loader2, Wrench, User, Hammer,
  Info, AlertTriangle, Clock, Gauge, Zap,
} from 'lucide-react';
import api from '@/services/api';
import { avisar, confirmar } from '@/utils/avisos';
import { claseOpcion } from '@/utils/coloresOpciones';
import { EnlacesRelacionados } from '@/components/EnlacesRelacionados';
import { SoloConsulta } from '@/components/SoloConsulta';
import { CAP, useCapacidades } from '@/utils/capacidades';

const TABS = ['Centros de costo', 'Recursos', 'Capacidad usada'] as const;
type Tab = (typeof TABS)[number];

const ICONO_RECURSO: Record<string, any> = {
  MAQUINA: Wrench, PERSONA: User, HERRAMIENTA: Hammer,
};

export function CentrosYRecursosPage() {
  const [tab, setTab] = useState<Tab>('Centros de costo');
  /* La capacidad usada es toda pesos: sin «ver costos» la pestaña no sale
   * (el servidor la negaría igual). */
  const { puede } = useCapacidades();
  const verCostos = puede(CAP.prodCostos);

  return (
    <div className="p-4 max-w-6xl mx-auto">
      <div className="flex items-center gap-2 mb-1">
        <Factory className="w-6 h-6 text-blue-600" />
        <h1 className="text-xl font-semibold">Centros de costo y recursos</h1>
      </div>
      <p className="text-sm text-gray-600 mb-2">
        Dónde se trabaja y con qué. Aquí se captura lo que cuesta una hora de cada
        máquina y de cada persona, para que el costo de un lote deje de ser sólo
        materiales.
      </p>
      <EnlacesRelacionados a={['energia', 'recetas', 'ordenes', 'activoFijo']} className="mb-4" />
      <SoloConsulta cap="produccion:catalogos" para="dar de alta centros, máquinas o personas" className="mb-4" />

      <div className="flex gap-1 mb-3">
        {TABS.filter((t) => t !== 'Capacidad usada' || verCostos).map((t, i) => (
          <button key={t} onClick={() => setTab(t)} className={claseOpcion(i, tab === t)}>
            {t}
          </button>
        ))}
      </div>

      {tab === 'Centros de costo' && <Centros />}
      {tab === 'Recursos' && <Recursos />}
      {tab === 'Capacidad usada' && verCostos && <Capacidad />}
    </div>
  );
}

// ===========================================================================

function Centros() {
  const { data, refetch } = useQuery({
    queryKey: ['centros-costo'], queryFn: () => api.centrosCosto(),
  });
  const [codigo, setCodigo] = useState('');
  const [nombre, setNombre] = useState('');
  const [tipo, setTipo] = useState('PRODUCTIVO');
  const [padreId, setPadreId] = useState('');
  const [guardando, setGuardando] = useState(false);

  const centros: any[] = data?.data || [];
  const raices = centros.filter((c) => !c.padreId);

  async function guardar() {
    if (!codigo.trim() || !nombre.trim()) {
      avisar('Hacen falta el código y el nombre.'); return;
    }
    setGuardando(true);
    try {
      await api.guardarCentroCosto({
        codigo: codigo.trim(), nombre: nombre.trim(), tipo,
        padreId: padreId || null,
      });
      setCodigo(''); setNombre(''); setPadreId('');
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  async function borrar(c: any) {
    if (!(await confirmar(`¿Doy de baja "${c.nombre}"?`))) return;
    try { await api.borrarCentroCosto(c.id); refetch(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo borrar.'); }
  }

  return (
    <div className="space-y-3">
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-900">
        <Info className="w-4 h-4 inline mr-1" />
        Un centro <strong>PRODUCTIVO</strong> fabrica y su costo entra al producto.
        Uno de <strong>SERVICIO</strong> (mantenimiento, calidad) reparte a los
        productivos. Uno de <strong>GASTO</strong> (oficina, ventas){' '}
        <strong>no entra al inventario</strong>: es gasto del periodo.
      </div>

      <div className="bg-white border rounded-lg p-3">
        <h3 className="font-medium text-sm mb-2">Agregar centro de costo</h3>
        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
          <div>
            <label className="block text-xs font-medium mb-1">Código</label>
            <input value={codigo} onChange={(e) => setCodigo(e.target.value)}
                   placeholder="LIN1"
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1">Nombre</label>
            <input value={nombre} onChange={(e) => setNombre(e.target.value)}
                   placeholder="Línea de extrusión"
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Tipo</label>
            <select value={tipo} onChange={(e) => setTipo(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="PRODUCTIVO">Productivo</option>
              <option value="SERVICIO">Servicio</option>
              <option value="GASTO">Gasto</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Dentro de <span className="text-gray-500 font-normal">(opcional)</span>
            </label>
            <select value={padreId} onChange={(e) => setPadreId(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— ninguno —</option>
              {raices.map((c) => (
                <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>
              ))}
            </select>
          </div>
        </div>
        <div className="flex justify-end mt-2">
          <button onClick={guardar} disabled={guardando}
                  className="inline-flex items-center gap-1 bg-blue-600 text-white
                             px-3 py-1.5 rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Agregar
          </button>
        </div>
        <p className="text-xs text-gray-500 mt-2">
          Un solo nivel: una máquina dentro de una línea. Más niveles complican el
          reparto sin aportar nada a un taller.
        </p>
      </div>

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">
          Centros ({centros.length})
        </h3>
        {centros.length === 0 ? (
          <p className="px-3 py-6 text-sm text-gray-500">
            Ninguno todavía. Sin centros no se pueden dar de alta recursos.
          </p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr>
                <th className="text-left px-3 py-2">Código</th>
                <th className="text-left px-3 py-2">Nombre</th>
                <th className="text-left px-3 py-2">Tipo</th>
                <th className="text-right px-3 py-2">Recursos</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {centros.map((c) => (
                <tr key={c.id} className="border-t">
                  <td className="px-3 py-2 font-mono text-xs">{c.codigo}</td>
                  <td className="px-3 py-2">
                    {c.padreNombre && (
                      <span className="text-gray-400 text-xs">{c.padreNombre} › </span>
                    )}
                    {c.nombre}
                  </td>
                  <td className="px-3 py-2">
                    <span className={`text-xs px-2 py-0.5 rounded ${
                      c.tipo === 'PRODUCTIVO' ? 'bg-green-100 text-green-800'
                      : c.tipo === 'SERVICIO' ? 'bg-blue-100 text-blue-800'
                      : 'bg-amber-100 text-amber-800'}`}>
                      {c.tipo.toLowerCase()}
                    </span>
                    {!c.entraAlInventario && (
                      <span className="text-xs text-amber-700 block mt-0.5">
                        no entra al inventario
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{c.recursos}</td>
                  <td className="px-3 py-2 text-right">
                    <button onClick={() => borrar(c)} className="text-red-600">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ===========================================================================

function Recursos() {
  const { data: cen } = useQuery({
    queryKey: ['centros-costo'], queryFn: () => api.centrosCosto(),
  });
  const { data, refetch } = useQuery({
    queryKey: ['recursos'], queryFn: () => api.recursos(),
  });
  const { data: unid } = useQuery({
    queryKey: ['unidades-catalogo'], queryFn: () => api.unidadesCatalogo(),
    staleTime: 1000 * 60 * 60,
  });

  const [form, setForm] = useState<any>({
    codigo: '', nombre: '', tipo: 'MAQUINA', centroCostoId: '',
    horasNormalesMes: '', vidaUtilPiezas: '',
    potenciaKw: '', factorCarga: '', consumoEspecifico: '',
    consumoEspecificoUnidad: 'KGM', metodoEnergia: 'NINGUNO', empleadoId: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [verTarifa, setVerTarifa] = useState<any>(null);
  const [verConsumo, setVerConsumo] = useState<any>(null);
  /* El trabajador de nomina de cada persona: sin el, el reparto de mano de obra
   * no puede leer sus checadas. La lista pide produccion:catalogos. */
  const { puede } = useCapacidades();
  const puedeLigar = puede(CAP.prodCatalogos);
  /* La tarifa de una persona es su sueldo con prestaciones: la ve quien ve costos. */
  const verCostos = puede(CAP.prodCostos);
  const { data: emp, refetch: recargarEmpleados } = useQuery({
    queryKey: ['empleados-para-recurso'], queryFn: () => api.empleadosParaRecurso(), enabled: puedeLigar,
  });
  const empleados: any[] = emp?.data || [];

  async function ligar(r: any, empleadoId: string) {
    try {
      await api.ligarEmpleadoRecurso(r.id, empleadoId || null);
      refetch(); recargarEmpleados();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo ligar.');
    }
  }

  const centros: any[] = cen?.data || [];
  const recursos: any[] = data?.data || [];
  const unidadesMasa = useMemo(
    () => (unid?.data?.magnitudes || [])
      .flatMap((m: any) => m.unidades)
      .filter((u: any) => ['MASA', 'LONGITUD', 'SUPERFICIE', 'PIEZA', 'VOLUMEN']
        .includes(u.magnitud)),
    [unid],
  );

  const set = (k: string, v: any) => setForm((f: any) => ({ ...f, [k]: v }));

  async function guardar() {
    if (!form.codigo.trim() || !form.nombre.trim()) {
      avisar('Hacen falta el código y el nombre.'); return;
    }
    if (!form.centroCostoId) { avisar('Elige el centro de costo.'); return; }
    setGuardando(true);
    try {
      await api.guardarRecurso({
        ...form,
        codigo: form.codigo.trim(), nombre: form.nombre.trim(),
        horasNormalesMes: form.horasNormalesMes || null,
        vidaUtilPiezas: form.vidaUtilPiezas || null,
        potenciaKw: form.potenciaKw || null,
        factorCarga: form.factorCarga || null,
        consumoEspecifico: form.consumoEspecifico || null,
        empleadoId: form.tipo === 'PERSONA' ? (form.empleadoId || null) : null,
      });
      recargarEmpleados();
      setForm({
        codigo: '', nombre: '', tipo: 'MAQUINA', centroCostoId: form.centroCostoId,
        horasNormalesMes: '', vidaUtilPiezas: '', potenciaKw: '', factorCarga: '',
        consumoEspecifico: '', consumoEspecificoUnidad: 'KGM', metodoEnergia: 'NINGUNO',
        empleadoId: '',
      });
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  async function borrar(r: any) {
    if (!(await confirmar(`¿Doy de baja "${r.nombre}"?`))) return;
    try { await api.borrarRecurso(r.id); refetch(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo borrar.'); }
  }

  const esHerramienta = form.tipo === 'HERRAMIENTA';

  return (
    <div className="space-y-3">
      {centros.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 text-sm text-amber-900">
          <AlertTriangle className="w-4 h-4 inline mr-1" />
          Primero hacen falta centros de costo: un recurso tiene que estar en alguno.
        </div>
      )}

      <div className="bg-white border rounded-lg p-3">
        <h3 className="font-medium text-sm mb-2">Agregar recurso</h3>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-2 items-end">
          <div>
            <label className="block text-xs font-medium mb-1">Código</label>
            <input value={form.codigo} onChange={(e) => set('codigo', e.target.value)}
                   placeholder="EXT1"
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1">Nombre</label>
            <input value={form.nombre} onChange={(e) => set('nombre', e.target.value)}
                   placeholder="Extrusora 30 HP"
                   className="w-full border rounded px-2 py-1.5 text-sm" />
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Tipo</label>
            <select value={form.tipo} onChange={(e) => set('tipo', e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="MAQUINA">Máquina</option>
              <option value="PERSONA">Persona</option>
              <option value="HERRAMIENTA">Herramienta</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Centro</label>
            <select value={form.centroCostoId}
                    onChange={(e) => set('centroCostoId', e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— elige —</option>
              {centros.map((c) => (
                <option key={c.id} value={c.id}>{c.codigo} — {c.nombre}</option>
              ))}
            </select>
          </div>
        </div>

        {form.tipo === 'PERSONA' && (
          <div className="mt-2 max-w-md">
            <label className="block text-xs font-medium mb-1">Trabajador de nómina</label>
            <select value={form.empleadoId} onChange={(e) => set('empleadoId', e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— sin ligar —</option>
              {empleados.map((x) => (
                <option key={x.id} value={x.id} disabled={!!x.ligadoA}>
                  {x.nombre}{x.ligadoA ? ` (ya es ${x.ligadoA})` : ''}
                </option>
              ))}
            </select>
            <p className="text-xs text-gray-500 mt-1">
              De aquí salen sus horas: el reparto de mano de obra lee las checadas de ese trabajador.
            </p>
          </div>
        )}

        {esHerramienta ? (
          <div className="mt-2 max-w-xs">
            <label className="block text-xs font-medium mb-1">
              Vida útil en piezas <span className="text-red-600">*</span>
            </label>
            <input value={form.vidaUtilPiezas}
                   onChange={(e) => set('vidaUtilPiezas', e.target.value)}
                   placeholder="50000" inputMode="numeric"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            <p className="text-xs text-gray-500 mt-1">
              Un molde que dura 50,000 inyecciones reparte su costo entre esas, no se
              carga al lote que lo estrenó.
            </p>
          </div>
        ) : (
          <div className="mt-2 max-w-xs">
            <label className="block text-xs font-medium mb-1">
              Horas normales al mes <span className="text-red-600">*</span>
            </label>
            <input value={form.horasNormalesMes}
                   onChange={(e) => set('horasNormalesMes', e.target.value)}
                   placeholder="160" inputMode="decimal"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            <p className="text-xs text-gray-500 mt-1">
              Lo que se espera que dé en un mes corriente, <strong>no lo que dio</strong>.
              Dividir entre lo real mete el costo de estar parado dentro del producto.
            </p>
          </div>
        )}

        {form.tipo === 'MAQUINA' && (
          <div className="mt-3 pt-3 border-t">
            <h4 className="text-xs font-medium mb-2 flex items-center gap-1">
              <Zap className="w-3.5 h-3.5" /> Cómo se estima lo que consume
            </h4>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
              <div>
                <label className="block text-xs font-medium mb-1">Método</label>
                <select value={form.metodoEnergia}
                        onChange={(e) => set('metodoEnergia', e.target.value)}
                        className="w-full border rounded px-2 py-1.5 text-sm">
                  <option value="NINGUNO">No se estima</option>
                  <option value="ESPECIFICO">Consumo específico</option>
                  <option value="PLACA">Placa × factor de carga</option>
                </select>
              </div>

              {form.metodoEnergia === 'PLACA' && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1">Potencia (kW)</label>
                    <input value={form.potenciaKw}
                           onChange={(e) => set('potenciaKw', e.target.value)}
                           placeholder="37.371" inputMode="decimal"
                           className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">
                      Factor de carga
                    </label>
                    <input value={form.factorCarga}
                           onChange={(e) => set('factorCarga', e.target.value)}
                           placeholder="0.70" inputMode="decimal"
                           className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
                  </div>
                </>
              )}

              {form.metodoEnergia === 'ESPECIFICO' && (
                <>
                  <div>
                    <label className="block text-xs font-medium mb-1">kWh por unidad</label>
                    <input value={form.consumoEspecifico}
                           onChange={(e) => set('consumoEspecifico', e.target.value)}
                           placeholder="0.85" inputMode="decimal"
                           className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">Por unidad de</label>
                    <select value={form.consumoEspecificoUnidad}
                            onChange={(e) => set('consumoEspecificoUnidad', e.target.value)}
                            className="w-full border rounded px-2 py-1.5 text-sm">
                      {unidadesMasa.map((u: any) => (
                        <option key={u.codigo} value={u.codigo}>{u.nombre}</option>
                      ))}
                    </select>
                  </div>
                </>
              )}
            </div>

            {form.metodoEnergia === 'PLACA' && (
              <p className="text-xs text-amber-700 mt-2">
                El factor de carga va <strong>entre 0 y 1</strong>: un 70% se captura
                como 0.70, no como 70. Y la placa es el <strong>máximo</strong> que la
                máquina puede jalar: para un proceso continuo —extrusión, inyección,
                horneado— el consumo específico es más fiel. En una extrusora de 30 HP,
                por placa sale un 85% de más.
              </p>
            )}
            {form.metodoEnergia === 'ESPECIFICO' && (
              <p className="text-xs text-gray-500 mt-2">
                Es como la industria lo mide y como viene en la ficha de la máquina.
                El método bueno para procesos continuos.
              </p>
            )}
          </div>
        )}

        <div className="flex justify-end mt-3">
          <button onClick={guardar} disabled={guardando || centros.length === 0}
                  className="inline-flex items-center gap-1 bg-blue-600 text-white
                             px-3 py-1.5 rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Agregar
          </button>
        </div>
      </div>

      <div className="bg-white border rounded-lg">
        <h3 className="font-medium text-sm px-3 py-2 border-b">
          Recursos ({recursos.length})
        </h3>
        {recursos.length === 0 ? (
          <p className="px-3 py-6 text-sm text-gray-500">Ninguno todavía.</p>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600 text-xs">
              <tr>
                <th className="text-left px-3 py-2">Recurso</th>
                <th className="text-left px-3 py-2">Centro</th>
                <th className="text-right px-3 py-2">Capacidad normal</th>
                <th className="text-left px-3 py-2">Energía</th>
                <th className="px-3 py-2" />
              </tr>
            </thead>
            <tbody>
              {recursos.map((r) => {
                const Icono = ICONO_RECURSO[r.tipo] || Wrench;
                return (
                  <tr key={r.id} className="border-t">
                    <td className="px-3 py-2">
                      <span className="inline-flex items-center gap-1.5">
                        <Icono className="w-4 h-4 text-gray-400" />
                        <span>
                          {r.nombre}
                          <span className="text-xs text-gray-500 block">{r.codigo}</span>
                        </span>
                      </span>
                      {r.tipo === 'PERSONA' && (puedeLigar ? (
                        <select value={r.empleadoId || ''} onChange={(e) => ligar(r, e.target.value)}
                                title="El trabajador de nómina de quien se leen las checadas"
                                className={`mt-1 block w-56 border rounded px-1 py-0.5 text-xs ${
                                  r.empleadoId ? '' : 'border-amber-400 text-amber-800'}`}>
                          <option value="">sin trabajador: no entra al reparto</option>
                          {empleados.map((x) => (
                            <option key={x.id} value={x.id} disabled={!!x.ligadoA && x.ligadoA !== r.codigo}>
                              {x.nombre}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <span className={`text-xs block mt-1 ${r.empleado ? 'text-gray-500' : 'text-amber-700'}`}>
                          {r.empleado ? `Trabajador: ${r.empleado}` : 'Sin trabajador de nómina ligado'}
                        </span>
                      ))}
                    </td>
                    <td className="px-3 py-2 text-gray-600">
                      {r.centro}
                      {r.centroTipo === 'GASTO' && (
                        <span className="text-xs text-amber-700 block">
                          centro de gasto
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono">
                      {r.tipo === 'HERRAMIENTA'
                        ? <>{Number(r.vidaUtilPiezas).toLocaleString('es-MX')}{' '}
                            <span className="text-xs text-gray-500">piezas</span></>
                        : <>{Number(r.horasNormalesMes)}{' '}
                            <span className="text-xs text-gray-500">h/mes</span></>}
                    </td>
                    <td className="px-3 py-2 text-xs text-gray-600">
                      {r.metodoEnergia === 'ESPECIFICO'
                        ? `${Number(r.consumoEspecifico)} kWh/${r.consumoEspecificoUnidad}`
                        : r.metodoEnergia === 'PLACA'
                        ? `${Number(r.potenciaKw)} kW × ${Number(r.factorCarga)}`
                        : '—'}
                    </td>
                    <td className="px-3 py-2 text-right whitespace-nowrap">
                      {verCostos && (
                        <button onClick={() => setVerTarifa(r)}
                                className="text-blue-600 text-xs mr-2">
                          Tarifa
                        </button>
                      )}
                      {r.tipo === 'MAQUINA' && (
                        <button onClick={() => setVerConsumo(r)}
                                title="Cuánta energía gasta por hora: es lo que se cobra a la orden"
                                className="text-blue-600 text-xs mr-2">
                          Consumo
                        </button>
                      )}
                      <button onClick={() => borrar(r)} className="text-red-600">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {verTarifa && (
        <Tarifa recurso={verTarifa} cerrar={() => setVerTarifa(null)} />
      )}
      {verConsumo && (
        <ConsumoEnergia recurso={verConsumo} cerrar={() => setVerConsumo(null)} />
      )}
    </div>
  );
}

// ===========================================================================

/**
 * Lo que la máquina gasta de cada fuente. La orden cobra la energía con esto:
 * horas estándar × consumo, llevado a kWh y a pesos con la tarifa vigente de
 * la fuente. Si la tarifa por hora de la máquina ya traía energía, al haber
 * consumo declarado ésa se deja de cobrar (no se paga la luz dos veces).
 */
function ConsumoEnergia({ recurso, cerrar }: any) {
  const { data, refetch } = useQuery({
    queryKey: ['energia-recurso', recurso.id], queryFn: () => api.energiaDeRecurso(recurso.id),
  });
  const { data: fue } = useQuery({ queryKey: ['fuentes-energia'], queryFn: () => api.fuentesEnergia() });
  const [f, setF] = useState<any>({ fuenteId: '', consumo: '', base: 'HORA', nota: '' });
  const [guardando, setGuardando] = useState(false);
  const renglones: any[] = data?.data || [];
  const fuentes: any[] = fue?.data || [];
  const elegida = fuentes.find((x) => x.id === f.fuenteId);
  /* El motor cobra el consumo como kWh (conversion.ts: kWh × costo del kWh). Una fuente con
   * kWh por unidad (gas, diésel, luz) se captura en kWh; una sin conversión (agua) en su unidad
   * de compra. Antes la pantalla decía «m³» para el gas y el motor lo tomaba como kWh: 762 m³
   * de gas costaban como 762 kWh (ERRORES #226). */
  const unidadDe = (fu: any) => (fu?.kwhPorUnidad ? 'kWh' : (fu?.unidadCompra || ''));

  async function guardar() {
    if (!f.fuenteId || !f.consumo.trim()) { avisar('Elige la fuente y escribe el consumo.'); return; }
    setGuardando(true);
    try {
      await api.guardarEnergiaDeRecurso(recurso.id, f);
      setF({ fuenteId: '', consumo: '', base: 'HORA', nota: '' });
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  async function quitar(x: any) {
    if (!(await confirmar(`¿Quito el consumo de ${x.nombre}?`))) return;
    try { await api.borrarEnergiaDeRecurso(x.id); refetch(); }
    catch (e: any) { avisar(e?.response?.data?.message || 'No se pudo quitar.'); }
  }

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-2xl w-full p-4 max-h-[90vh] overflow-auto">
        <div className="flex items-start justify-between mb-3">
          <div>
            <h2 className="font-medium">Consumo de energía — {recurso.nombre}</h2>
            <p className="text-xs text-gray-500">
              {recurso.codigo} · se cobra a cada orden por sus horas de máquina estándar
            </p>
          </div>
          <button onClick={cerrar} className="text-gray-400 text-xl leading-none">×</button>
        </div>

        {fuentes.length === 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded p-3 mb-3 text-sm text-amber-900">
            <AlertTriangle className="w-4 h-4 inline mr-1" />
            Primero da de alta la fuente (luz, gas…) y su precio en Producción → Energía.
          </div>
        )}

        <table className="w-full text-sm mb-3">
          <thead className="bg-gray-50 text-gray-600 text-xs">
            <tr>
              <th className="text-left px-2 py-1.5">Fuente</th>
              <th className="text-right px-2 py-1.5">Consumo</th>
              <th className="text-left px-2 py-1.5">Por</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {renglones.length === 0 && (
              <tr><td colSpan={4} className="px-2 py-3 text-gray-500 text-xs">
                Sin consumo declarado: la orden no le cobra energía a esta máquina, salvo la que
                traiga su tarifa por hora.
              </td></tr>
            )}
            {renglones.map((x) => (
              <tr key={x.id} className="border-t">
                <td className="px-2 py-1.5">{x.codigo} — {x.nombre}</td>
                <td className="px-2 py-1.5 text-right font-mono">{Number(x.consumo)} {unidadDe(fuentes.find((y) => y.id === x.fuenteId)) || x.unidadCompra}</td>
                <td className="px-2 py-1.5">{x.base === 'HORA' ? 'hora de máquina' : 'unidad producida'}</td>
                <td className="px-2 py-1.5 text-right">
                  <button onClick={() => quitar(x)} className="text-red-600"><Trash2 className="w-4 h-4" /></button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>

        <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-medium mb-1">Fuente</label>
            <select value={f.fuenteId} onChange={(e) => setF({ ...f, fuenteId: e.target.value })}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— elige —</option>
              {fuentes.map((x) => <option key={x.id} value={x.id}>{x.codigo} — {x.nombre}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">
              Consumo{elegida ? ` (${unidadDe(elegida)})` : ''}
            </label>
            <input value={f.consumo} onChange={(e) => setF({ ...f, consumo: e.target.value })}
                   inputMode="decimal" placeholder="10"
                   className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
            {elegida?.kwhPorUnidad && elegida.unidadCompra !== 'KWH' && Number(f.consumo) > 0 && (
              <p className="text-[11px] text-gray-500 mt-0.5">
                = {(Number(f.consumo) / Number(elegida.kwhPorUnidad)).toLocaleString('es-MX', { maximumFractionDigits: 2 })} {elegida.unidadCompra}
                {' '}(a {Number(elegida.kwhPorUnidad)} kWh por {elegida.unidadCompra})
              </p>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Por</label>
            <select value={f.base} onChange={(e) => setF({ ...f, base: e.target.value })}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="HORA">hora de máquina</option>
              <option value="UNIDAD">unidad producida</option>
            </select>
          </div>
        </div>
        <div className="flex items-center justify-between mt-2">
          <p className="text-xs text-gray-500">
            En la unidad en que se COMPRA la fuente (kWh, litros…). NEXO la lleva a kWh con los
            datos de la fuente. Guardar otra vez la misma fuente la reemplaza.
          </p>
          <button onClick={guardar} disabled={guardando}
                  className="inline-flex items-center gap-1 bg-blue-600 text-white px-3 py-1.5 rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
            Guardar
          </button>
        </div>
      </div>
    </div>
  );
}

function Tarifa({ recurso, cerrar }: any) {
  const { data, refetch } = useQuery({
    queryKey: ['tarifas-recurso', recurso.id],
    queryFn: () => api.tarifasRecurso(recurso.id),
  });
  const { data: dep } = useQuery({
    queryKey: ['depreciacion-sugerida', recurso.id],
    queryFn: () => api.depreciacionSugerida(recurso.id),
    enabled: recurso.tipo === 'MAQUINA',
  });

  const [f, setF] = useState<any>({
    costoDirectoHora: '', factorPrestaciones: '', depreciacionHora: '',
    mantenimientoHora: '', energiaHora: '', otrosHora: '', nota: '',
  });
  const [guardando, setGuardando] = useState(false);
  const [avisos, setAvisos] = useState<string[]>([]);

  const tarifas: any[] = data?.data || [];
  const vigente = tarifas.find((t) => t.vigente);
  const sugerida = dep?.data;

  const set = (k: string, v: any) => setF((x: any) => ({ ...x, [k]: v }));

  async function guardar() {
    setGuardando(true); setAvisos([]);
    try {
      const r = await api.guardarTarifaRecurso(recurso.id, f);
      setAvisos(r.data.avisos || []);
      setF({
        costoDirectoHora: '', factorPrestaciones: '', depreciacionHora: '',
        mantenimientoHora: '', energiaHora: '', otrosHora: '', nota: '',
      });
      refetch();
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo guardar.');
    } finally {
      setGuardando(false);
    }
  }

  const campos: Array<[string, string, string]> = [
    ['costoDirectoHora', 'Costo directo / hora', 'El sueldo base, sin cargas'],
    ['factorPrestaciones', 'Prestaciones y cargas (%)', 'Aguinaldo, vacaciones, prima, IMSS, INFONAVIT'],
    ['depreciacionHora', 'Depreciación / hora', 'Del activo fijo, entre horas normales'],
    ['mantenimientoHora', 'Mantenimiento / hora', ''],
    ['energiaHora', 'Energía / hora', ''],
    ['otrosHora', 'Otros / hora', ''],
  ];

  return (
    <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
      <div className="bg-white rounded-lg max-w-3xl w-full p-4 max-h-[90vh] overflow-auto">
        <div className="flex items-start justify-between mb-3">
          <div>
            <h2 className="font-medium">Tarifa por hora — {recurso.nombre}</h2>
            <p className="text-xs text-gray-500">
              {recurso.codigo} · {Number(recurso.horasNormalesMes || 0)} horas normales al mes
            </p>
          </div>
          <button onClick={cerrar} className="text-gray-400 text-xl leading-none">×</button>
        </div>

        {vigente && (
          <div className="bg-green-50 border border-green-200 rounded p-3 mb-3 text-sm">
            <div className="flex items-baseline justify-between">
              <span className="text-green-900 font-medium">
                Vigente desde {vigente.vigenteDesde}
              </span>
              <span className="text-2xl font-mono text-green-900">
                ${Number(vigente.calculada.total).toFixed(4)}<span className="text-sm">/h</span>
              </span>
            </div>
            <ul className="text-xs text-green-800 mt-1 space-y-0.5">
              {vigente.calculada.desglose.map((d: string, i: number) => (
                <li key={i}>{d}</li>
              ))}
            </ul>
          </div>
        )}

        {sugerida?.hay && (
          <div className="bg-blue-50 border border-blue-200 rounded p-3 mb-3 text-sm text-blue-900">
            <Info className="w-4 h-4 inline mr-1" />
            El activo <strong>{sugerida.activo}</strong> aporta{' '}
            <strong>${Number(sugerida.depreciacionHora).toFixed(6)}/h</strong> de
            depreciación.
            <div className="text-xs mt-0.5 font-mono">{sugerida.explicacion}</div>
            {sugerida.nota && <div className="text-xs mt-1">{sugerida.nota}</div>}
            <button
              onClick={() => set('depreciacionHora', sugerida.depreciacionHora)}
              className="mt-2 text-xs bg-blue-600 text-white px-2 py-1 rounded">
              Usar esta cifra
            </button>
          </div>
        )}
        {sugerida && !sugerida.hay && (
          <p className="text-xs text-gray-500 mb-3">
            <Info className="w-3 h-3 inline mr-1" />{sugerida.motivo}
          </p>
        )}

        <h3 className="font-medium text-sm mb-2">Capturar tarifa nueva</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          {campos.map(([k, etiqueta, ayuda]) => (
            <div key={k}>
              <label className="block text-xs font-medium mb-1">{etiqueta}</label>
              <input value={f[k]} onChange={(e) => set(k, e.target.value)}
                     inputMode="decimal" placeholder="0"
                     className="w-full border rounded px-2 py-1.5 text-sm font-mono" />
              {ayuda && <p className="text-xs text-gray-500 mt-0.5">{ayuda}</p>}
            </div>
          ))}
        </div>

        <div className="mt-2">
          <label className="block text-xs font-medium mb-1">Nota</label>
          <input value={f.nota} onChange={(e) => set('nota', e.target.value)}
                 placeholder="De dónde salen estas cifras"
                 className="w-full border rounded px-2 py-1.5 text-sm" />
        </div>

        <p className="text-xs text-gray-600 mt-2">
          Guardar <strong>cierra la tarifa anterior</strong> en vez de pisarla: el costo
          de un lote de marzo se calculó con la tarifa de marzo, y subir el sueldo en
          noviembre no puede cambiarlo.
        </p>

        {avisos.length > 0 && (
          <div className="bg-amber-50 border border-amber-200 rounded p-3 mt-3 text-sm text-amber-900">
            <ul className="space-y-1">
              {avisos.map((a, i) => (
                <li key={i} className="flex items-start gap-1">
                  <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" /> {a}
                </li>
              ))}
            </ul>
          </div>
        )}

        <div className="flex justify-end gap-2 mt-3">
          <button onClick={cerrar} className="px-3 py-1.5 border rounded text-sm">
            Cerrar
          </button>
          <button onClick={guardar} disabled={guardando}
                  className="px-3 py-1.5 bg-blue-600 text-white rounded text-sm disabled:opacity-50">
            {guardando ? <Loader2 className="w-4 h-4 animate-spin" /> : 'Guardar tarifa'}
          </button>
        </div>

        {tarifas.length > 1 && (
          <div className="mt-4 pt-3 border-t">
            <h3 className="font-medium text-sm mb-2">Historial</h3>
            <table className="w-full text-xs">
              <thead className="text-gray-600">
                <tr>
                  <th className="text-left py-1">Desde</th>
                  <th className="text-left py-1">Hasta</th>
                  <th className="text-right py-1">Mano de obra</th>
                  <th className="text-right py-1">Indirecto</th>
                  <th className="text-right py-1">Total/h</th>
                </tr>
              </thead>
              <tbody>
                {tarifas.map((t) => (
                  <tr key={t.id} className={`border-t ${t.vigente ? 'font-medium' : 'text-gray-500'}`}>
                    <td className="py-1">{t.vigenteDesde}</td>
                    <td className="py-1">{t.vigenteHasta || 'vigente'}</td>
                    <td className="py-1 text-right font-mono">
                      ${Number(t.calculada.manoObra).toFixed(2)}
                    </td>
                    <td className="py-1 text-right font-mono">
                      ${Number(t.calculada.indirecto).toFixed(2)}
                    </td>
                    <td className="py-1 text-right font-mono">
                      ${Number(t.calculada.total).toFixed(4)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ===========================================================================

function Capacidad() {
  const { data } = useQuery({ queryKey: ['recursos'], queryFn: () => api.recursos() });
  const [recursoId, setRecursoId] = useState('');
  const [horas, setHoras] = useState('');
  const [r, setR] = useState<any>(null);
  const [calculando, setCalculando] = useState(false);

  const recursos: any[] = (data?.data || []).filter((x: any) => x.tipo !== 'HERRAMIENTA');

  async function medir() {
    if (!recursoId || !horas) { avisar('Elige el recurso y di cuántas horas trabajó.'); return; }
    setCalculando(true); setR(null);
    try {
      const res = await api.absorcionRecurso(recursoId, horas);
      setR(res.data);
    } catch (e: any) {
      avisar(e?.response?.data?.message || 'No se pudo calcular.');
    } finally {
      setCalculando(false);
    }
  }

  const n = (x: any, d = 2) => Number(x || 0).toLocaleString('es-MX',
    { minimumFractionDigits: d, maximumFractionDigits: d });

  return (
    <div className="space-y-3">
      <div className="bg-blue-50 border border-blue-200 rounded-lg p-3 text-sm text-blue-900">
        <Gauge className="w-4 h-4 inline mr-1" />
        Si una máquina puede dar 160 horas al mes y trabajó 40, dividir su costo entre
        40 cuadruplica el costo de cada pieza y mete el precio de estar parada dentro
        del inventario. <strong>Al vender esas piezas, el margen miente.</strong> Aquí
        se ve cuánto absorbieron los productos y cuánto costó la capacidad sin usar.
      </div>

      <div className="bg-white border rounded-lg p-3">
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-[240px]">
            <label className="block text-xs font-medium mb-1">Recurso</label>
            <select value={recursoId} onChange={(e) => setRecursoId(e.target.value)}
                    className="w-full border rounded px-2 py-1.5 text-sm">
              <option value="">— elige —</option>
              {recursos.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.codigo} — {x.nombre} ({Number(x.horasNormalesMes)} h/mes)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium mb-1">Horas trabajadas</label>
            <input value={horas} onChange={(e) => setHoras(e.target.value)}
                   placeholder="40" inputMode="decimal"
                   className="w-32 border rounded px-2 py-1.5 text-sm font-mono" />
          </div>
          <button onClick={medir} disabled={calculando}
                  className="inline-flex items-center gap-2 bg-blue-600 text-white
                             px-4 py-2 rounded text-sm disabled:opacity-50">
            {calculando ? <Loader2 className="w-4 h-4 animate-spin" /> : <Clock className="w-4 h-4" />}
            Medir
          </button>
        </div>
      </div>

      {r && (
        <div className="bg-white border rounded-lg p-4">
          {r.sinTarifa ? (
            <p className="text-sm text-amber-800 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" /> {r.sinTarifa}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline justify-between gap-3 mb-3">
                <div>
                  <div className="text-xs text-gray-500">Ocupación</div>
                  <div className="text-3xl font-mono">{n(r.ocupacionPct)}%</div>
                  <div className="text-xs text-gray-500">
                    {n(r.horasReales)} de {n(r.horasNormales)} horas
                    {' · '}${n(r.tarifaHora, 4)}/h
                  </div>
                </div>
                <div className="text-sm text-right">
                  <div>
                    Al producto: <strong className="text-green-800">${n(r.absorbido)}</strong>
                  </div>
                  <div>
                    Al resultado:{' '}
                    <strong className={Number(r.noAbsorbido) > 0 ? 'text-amber-800' : ''}>
                      ${n(r.noAbsorbido)}
                    </strong>
                  </div>
                </div>
              </div>

              <div className="h-5 bg-amber-100 rounded overflow-hidden flex">
                <div className="bg-green-500 h-full"
                     style={{ width: `${Math.min(100, Number(r.ocupacionPct))}%` }} />
              </div>
              <div className="flex justify-between text-xs text-gray-500 mt-1">
                <span>verde: absorbido por los productos</span>
                <span>ámbar: capacidad no usada</span>
              </div>

              {r.aviso && (
                <p className="text-sm text-amber-900 bg-amber-50 border border-amber-200
                              rounded p-2 mt-3 flex items-start gap-2">
                  <Info className="w-4 h-4 mt-0.5 shrink-0" /> {r.aviso}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

export default CentrosYRecursosPage;
