/**
 * Asignación de cuentas — un solo lugar para decir a qué cuenta contable va cada
 * cosa antes de que la póliza se arme. Antes estaban regadas: ventas en Facturas,
 * compras en Proveedores, conceptos en Nómina. Aquí se juntan en pestañas, y cada
 * una reutiliza el mismo tablero que ya vivía en su pantalla.
 *
 *   Ventas   — cada ClaveProdServ (producto) a su cuenta de ingreso 401.
 *   Compras  — cada ClaveProdServ a su 115 (inventario) / 601 (gasto).
 *   Nómina   — cada concepto (percepción/deducción/provisión) a su cuenta.
 *   Producción — los papeles de la póliza de producción (PROD_*). Sólo aparece si
 *              la empresa tiene el módulo Producción.
 *   Pagos    — cobros y pagos no se asignan por partida: usan cuentas fijas por
 *              agrupador (208/209 y 118/119 del IVA, banco 102.01). Aquí sólo se
 *              comprueba que esas cuentas existan.
 */
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { claseOpcion } from '@/utils/coloresOpciones';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Tag, Truck, Users, Building2, HeartPulse, ArrowLeftRight, CheckCircle2, AlertTriangle, Layers, Brain, Factory } from 'lucide-react';
import api from '@/services/api';
import { useMascara } from '@/utils/cuenta';
import { SelectorCuentaId } from '@/components/SelectorCuenta';
import { TabIngresos, TabClientes } from './PolizasVenta';
import { TabCargos, TabProveedores } from './PolizasCompra';
import { ConceptosCuentasNomina } from '../nomina/NominaReportes';
import { BandejaCompras, MemoriaRfc } from './CodificacionRfc';
import { aniosContables } from '@/utils/anios';
import { usePeriodoTrabajo } from '@/utils/periodoActivo';
import { BarraPlantillaProduccion } from './PlantillaCuentas';

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

type Pest = 'ventas' | 'clientes' | 'compras' | 'proveedores' | 'nomina' | 'produccion' | 'pagos' | 'memoria';
const PESTANAS: Array<{ id: Pest; nombre: string; icono: any }> = [
  { id: 'ventas', nombre: 'Ventas (401)', icono: Tag },
  { id: 'clientes', nombre: 'Clientes', icono: Users },
  { id: 'compras', nombre: 'Compras (115/601)', icono: Truck },
  { id: 'proveedores', nombre: 'Proveedores', icono: Building2 },
  { id: 'nomina', nombre: 'Nómina', icono: HeartPulse },
  { id: 'produccion', nombre: 'Producción', icono: Factory },
  { id: 'pagos', nombre: 'Cobros y pagos', icono: ArrowLeftRight },
  { id: 'memoria', nombre: 'Memoria por RFC', icono: Brain },
];
// Pestañas OCULTAS temporalmente (2026-11-10) para medir qué tanto afectan: Clientes y
// Proveedores. Es reversible — vaciar este Set las vuelve a mostrar (nada se borra; sus
// tableros y datos siguen ahí). Se filtran al pintar las pestañas.
const OCULTAS = new Set<Pest>(['clientes', 'proveedores']);

export function AsignacionCuentasPage() {
  // `?pestana=nomina` abre directo esa pestaña: lo usan los enlaces de otras pantallas.
  const [params] = useSearchParams();
  const [pest, setPest] = useState<Pest>(() => {
    const p = PESTANAS.find((x) => x.id === params.get('pestana') && !OCULTAS.has(x.id));
    return p ? p.id : 'ventas';
  });
  /* Producción sólo si la empresa tiene el módulo: la ruta contesta 403 si no,
   * y entonces la pestaña no se pinta. */
  const prodQ = useQuery({ queryKey: ['cuentas-prod'], queryFn: () => api.cuentasProduccion(), retry: false });
  const conProduccion = prodQ.isSuccess;
  // Compras: la vista principal es FACTURA POR FACTURA (motor por RFC); la lista por
  // producto queda como vista secundaria (sigue alimentando al motor).
  const [vistaCompras, setVistaCompras] = useState<'facturas' | 'productos'>('facturas');
  const { anio, mes, setAnio, setMes } = usePeriodoTrabajo();
  const anios = aniosContables();

  const ctasQ = useQuery({ queryKey: ['ctas-mov'], queryFn: () => api.getCuentasContables() });
  const cuentas: any[] = (ctasQ.data?.data?.cuentas || []).filter((c: any) => c.permite_movimientos);

  const conMes = pest === 'ventas' || pest === 'compras';

  return (
    <div className="p-6 space-y-4 max-w-7xl">
      <div>
        <h1 className="text-2xl font-bold text-gray-900">Asignación de cuentas</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          A qué cuenta del catálogo va cada producto o concepto. Con esto la póliza sale exacta.
        </p>
      </div>

      <div className="flex flex-wrap items-center gap-2 justify-between">
        <div className="flex flex-wrap gap-1.5 flex-1">
          {PESTANAS.filter((p) => !OCULTAS.has(p.id) && (p.id !== 'produccion' || conProduccion)).map((p, i) => {
            const Ico = p.icono;
            return (
              <button key={p.id} onClick={() => setPest(p.id)}
                className={`inline-flex items-center gap-1.5 ${claseOpcion(i, pest === p.id)}`}>
                <Ico size={14} /> {p.nombre}
              </button>
            );
          })}
        </div>
        {conMes && (
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500">Mes:</span>
            <select value={mes} onChange={(e) => setMes(Number(e.target.value))} className="input py-1.5 text-sm">
              <option value={0}>Todo el año</option>
              {MESES.slice(1).map((m, i) => <option key={i + 1} value={i + 1}>{m}</option>)}
            </select>
            <select value={anio} onChange={(e) => setAnio(Number(e.target.value))} className="input py-1.5 text-sm w-24">
              {anios.map((a) => <option key={a} value={a}>{a}</option>)}
            </select>
          </div>
        )}
      </div>

      {/* Datalists que necesitan los tableros embebidos. */}

      {pest === 'ventas' && <><ModoContabilizacion tipo="ventas" cuentas={cuentas} /><TabIngresos anio={anio} mes={mes} cuentas={cuentas} /></>}
      {pest === 'clientes' && <TabClientes />}
      {pest === 'compras' && (
        <>
          <ModoContabilizacion tipo="compras" cuentas={cuentas} />
          <div className="flex items-center gap-1.5 text-sm">
            <span className="text-xs text-gray-500 mr-1">Ver:</span>
            <button onClick={() => setVistaCompras('facturas')}
              className={`px-3 py-1 rounded-lg border ${vistaCompras === 'facturas' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white hover:bg-gray-50'}`}>
              Factura por factura (agente)
            </button>
            <button onClick={() => setVistaCompras('productos')}
              className={`px-3 py-1 rounded-lg border ${vistaCompras === 'productos' ? 'bg-blue-600 text-white border-blue-600' : 'bg-white hover:bg-gray-50'}`}>
              Por producto (ClaveProdServ)
            </button>
          </div>
          {vistaCompras === 'facturas'
            ? <BandejaCompras anio={anio} mes={mes} cuentas={cuentas} />
            : <TabCargos anio={anio} mes={mes} cuentas={cuentas} />}
        </>
      )}
      {pest === 'memoria' && <MemoriaRfc cuentas={cuentas} />}
      {pest === 'proveedores' && <TabProveedores />}
      {pest === 'nomina' && <ConceptosCuentasNomina />}
      {pest === 'pagos' && <PagosInfo cuentas={cuentas} />}
      {pest === 'produccion' && (conProduccion
        ? <ProduccionCuentas cuentas={cuentas} roles={prodQ.data?.data || []} />
        : <p className="text-sm text-gray-500">Esta empresa no tiene el módulo Producción.</p>)}
    </div>
  );
}

/* Cobros y pagos no se asignan por partida: usan cuentas fijas por agrupador.
 * Aquí sólo se comprueba que existan (si falta una, la póliza de cobro/pago se
 * omite). */
/* Cobros y pagos: cuentas fijas ASIGNABLES por rol (agrupador). Si el catálogo
 * del cliente no usa la numeración del SAT, aquí se elige qué cuenta hace cada
 * papel; el motor (cuentaPorAgrupador) respeta ese override. */
function PagosInfo({ cuentas }: { cuentas: any[] }) {
  const qc = useQueryClient();
  const mascara = useMascara();
  const fijasQ = useQuery({ queryKey: ['cuentas-fijas'], queryFn: () => api.getCuentasFijas() });
  const fijas: Record<string, any> = fijasQ.data?.data || {};
  const porAgrup = useMemo(() => {
    const m = new Map<string, any>();
    for (const c of cuentas) if (c.codigo_agrupador && !m.has(c.codigo_agrupador)) m.set(c.codigo_agrupador, c);
    return m;
  }, [cuentas]);
  const asignar = useMutation({
    mutationFn: (v: { agr: string; id: string | null }) => api.setCuentaFija(v.agr, v.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cuentas-fijas'] }),
  });
  const necesarias: Array<[string, string]> = [
    ['102.01', 'Banco (cobros y pagos)'],
    ['208.01', 'IVA trasladado cobrado'],
    ['209.01', 'IVA trasladado no cobrado'],
    ['118.01', 'IVA acreditable pagado'],
    ['119.01', 'IVA'],
  ];
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600 bg-gray-50 border rounded p-3">
        Los <b>cobros y pagos</b> usan estas cuentas fijas. Si tu catálogo <b>no</b> usa la
        numeración del SAT, <b>asigna aquí</b> qué cuenta de tu catálogo hace cada papel — el motor
        la respeta aunque no se llame como en el Anexo 24.
      </p>
      <div className="bg-white rounded-lg shadow border divide-y">
        {necesarias.map(([agr, desc]) => {
          const fija = fijas[agr];
          const fallback = porAgrup.get(agr);
          const actualId = fija?.account_id || fallback?.id || '';
          return (
            <div key={agr} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <span className="font-mono text-gray-500 w-14">{agr}</span>
              <span className="text-gray-700 flex-1 min-w-[10rem]">{desc}</span>
              <div className="w-72">
                <SelectorCuentaId cuentas={cuentas} value={actualId || null} mascara={mascara} permitirCrear={false}
                  placeholder="— Elegir cuenta —" onChange={(id) => asignar.mutate({ agr, id: id || null })} />
              </div>
              {fija ? (
                <span className="flex items-center gap-1 text-emerald-700 text-xs"><CheckCircle2 size={13} /> asignada</span>
              ) : fallback ? (
                <span className="text-gray-400 text-xs">por agrupador</span>
              ) : (
                <span className="flex items-center gap-1 text-rose-600 text-xs"><AlertTriangle size={13} /> sin cuenta</span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* Producción: un renglón por papel de la póliza. SIN respaldo por agrupador SAT:
 * si la empresa no elige la cuenta, la póliza de la orden espera (Producción →
 * Contabilización dice cuál falta). Nunca se adivina una cuenta. */
function ProduccionCuentas({ cuentas, roles }: { cuentas: any[]; roles: any[] }) {
  const qc = useQueryClient();
  const mascara = useMascara();
  const asignar = useMutation({
    mutationFn: (v: { rol: string; id: string | null }) => api.setCuentaFija(v.rol, v.id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cuentas-prod'] }),
  });
  const grupos: Array<[string, string]> = [
    ['Activo', 'Inventarios'], ['Puente', 'Cuentas puente (se saldan cada mes)'], ['Resultado', 'Resultado y gasto'],
  ];
  const faltan = roles.filter((r) => !r.cuenta).length;
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-600 bg-gray-50 border rounded p-3">
        Cada orden de producción hace <b>una póliza al cerrarse</b> con estas cuentas. Elige la cuenta de tu
        catálogo que hace cada papel. {faltan > 0
          ? <span className="text-rose-700">Faltan {faltan}: mientras falte una que la póliza use, la póliza espera.</span>
          : <span className="text-emerald-700">Están todas.</span>}
      </p>
      <BarraPlantillaProduccion faltan={faltan} />
      {grupos.map(([nat, titulo]) => (
        <div key={nat}>
          <h3 className="text-sm font-semibold text-gray-700 mb-1">{titulo}</h3>
          <div className="bg-white rounded-lg shadow border divide-y">
            {roles.filter((r) => r.naturaleza === nat).map((r) => (
              <div key={r.rol} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
                <div className="flex-1 min-w-[16rem]">
                  <div className="text-gray-800">{r.nombre}</div>
                  <div className="text-xs text-gray-500">{r.para}</div>
                </div>
                <div className="w-72">
                  <SelectorCuentaId cuentas={cuentas} value={r.cuenta?.id || null} mascara={mascara} permitirCrear={false}
                    placeholder="— Elegir cuenta —" onChange={(id) => asignar.mutate({ rol: r.rol, id: id || null })} />
                </div>
                {r.cuenta
                  ? <span className="flex items-center gap-1 text-emerald-700 text-xs"><CheckCircle2 size={13} /> asignada</span>
                  : <span className="flex items-center gap-1 text-rose-600 text-xs"><AlertTriangle size={13} /> sin cuenta</span>}
              </div>
            ))}
          </div>
        </div>
      ))}
      {asignar.isError && (
        <p className="text-sm text-rose-700">{(asignar.error as any)?.response?.data?.message || 'No se pudo guardar.'}</p>
      )}
    </div>
  );
}

/* ── «Una sola cuenta» vs «separar por producto» (por Ventas / Compras) ──
 * El motor separa el XML por producto (cada ClaveProdServ a su cuenta). Aquí la
 * empresa puede elegir UNA cuenta única: toda la factura (el ingreso en ventas, el
 * gasto/compra en compras) se contabiliza ahí, sin separar. Se guarda como cuenta
 * fija del rol VENTA_CUENTA_UNICA / COMPRA_CUENTA_UNICA; vaciarla vuelve a separar. */
function ModoContabilizacion({ tipo, cuentas }: { tipo: 'ventas' | 'compras'; cuentas: any[] }) {
  const qc = useQueryClient();
  const mascara = useMascara();
  const rol = tipo === 'ventas' ? 'VENTA_CUENTA_UNICA' : 'COMPRA_CUENTA_UNICA';
  const fijasQ = useQuery({ queryKey: ['cuentas-fijas'], queryFn: () => api.getCuentasFijas() });
  const fijas: Record<string, any> = fijasQ.data?.data || {};
  const actualId: string = fijas[rol]?.account_id || '';
  const unica = !!actualId;
  const asignar = useMutation({
    mutationFn: (id: string | null) => api.setCuentaFija(rol, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['cuentas-fijas'] }),
  });
  // Elegibles: ingreso para ventas; activo/gasto/costo para compras.
  const elegibles = tipo === 'ventas'
    ? cuentas.filter((c) => c.tipo === 'INGRESO')
    : cuentas.filter((c) => ['ACTIVO', 'GASTO', 'COSTO'].includes(c.tipo));
  const queEs = tipo === 'ventas' ? 'el ingreso' : 'el gasto o la compra';

  return (
    <div className={`rounded-lg border p-3 mb-3 ${unica ? 'bg-indigo-50 border-indigo-200' : 'bg-gray-50 border-gray-200'}`}>
      <div className="flex items-start gap-2">
        <Layers size={16} className={`mt-0.5 shrink-0 ${unica ? 'text-indigo-600' : 'text-gray-400'}`} />
        <div className="text-sm text-gray-700 flex-1">
          <b>¿Separar por producto o a una sola cuenta?</b> Por omisión cada producto del XML va a su
          propia cuenta (la tabla de abajo). Si prefieres, elige <b>una sola cuenta</b> y toda la factura
          ({queEs}) se contabiliza ahí, sin separar por producto ni mapear cada clave.
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3 mt-2 pl-6">
        <div className="w-80">
          <SelectorCuentaId cuentas={elegibles} value={actualId || null} mascara={mascara} permitirCrear={false}
            placeholder="— Una sola cuenta (vacío = separar por producto) —"
            onChange={(id) => asignar.mutate(id || null)} />
        </div>
        {unica ? (
          <span className="text-xs text-indigo-700 flex items-center gap-1">
            <CheckCircle2 size={13} /> A una sola cuenta — la tabla de abajo queda en pausa.
          </span>
        ) : (
          <span className="text-xs text-gray-500 flex items-center gap-1">
            <AlertTriangle size={13} className="text-gray-400" /> Separando por producto (tabla de abajo).
          </span>
        )}
        {asignar.isPending && <span className="text-xs text-gray-400">guardando…</span>}
      </div>
    </div>
  );
}

export default AsignacionCuentasPage;
