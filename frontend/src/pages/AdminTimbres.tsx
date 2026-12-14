/**
 * Super-Admin → Timbres (inventario de la plataforma).
 *
 * Responde UNA pregunta: ¿cuándo hay que comprar más timbres?
 *
 * Para contestarla bien hacen falta tres cifras que no son la misma:
 *   · lo que QUEDA en el PAC (lo dice el PAC, no NEXO),
 *   · lo COMPROMETIDO —prepago que los clientes ya pagaron y no han usado—,
 *     que es una deuda y no stock libre,
 *   · el RITMO de consumo, que es lo que convierte un saldo en una fecha.
 *
 * El número grande es el LIBRE: lo que queda menos lo comprometido. Es el que
 * de verdad se puede gastar.
 *
 * Es de sólo lectura. Comprar se hace en el panel del PAC.
 */
import { useQuery } from '@tanstack/react-query';
import { Stamp, AlertTriangle, TrendingDown, Building2, Info } from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/** «2026-11» → «Noviembre/26», como en el resto del sistema. */
function etiquetaMes(m: string): string {
  const [a, mm] = String(m || '').split('-');
  if (!a || !mm) return m;
  return `${MESES[Number(mm)] || mm}/${a.slice(2)}`;
}

const num = (n: number | null | undefined) =>
  n === null || n === undefined ? '—' : Number(n).toLocaleString('es-MX');

function Tarjeta({ titulo, valor, pie, tono = 'gris', icono }: {
  titulo: string; valor: string; pie?: string; tono?: 'gris' | 'verde' | 'ambar' | 'rojo'; icono?: React.ReactNode;
}) {
  const tonos = {
    gris:  'bg-white border-gray-200',
    verde: 'bg-emerald-50 border-emerald-200',
    ambar: 'bg-amber-50 border-amber-200',
    rojo:  'bg-rose-50 border-rose-200',
  }[tono];
  return (
    <div className={`border rounded-lg p-4 ${tonos}`}>
      <div className="text-xs uppercase tracking-wide text-gray-500 flex items-center gap-1.5">
        {icono}{titulo}
      </div>
      <div className="text-3xl font-bold text-gray-900 mt-1">{valor}</div>
      {pie && <div className="text-xs text-gray-600 mt-1">{pie}</div>}
    </div>
  );
}

export function AdminTimbresPage() {
  const { user } = useAuthStore();
  const q = useQuery({ queryKey: ['admin-timbres'], queryFn: () => api.adminTimbres() });
  const emp = useQuery({ queryKey: ['admin-timbres-empresas'], queryFn: () => api.adminTimbresPorEmpresa() });

  if (user?.role !== 'SUPER_ADMIN') {
    return (
      <div className="bg-amber-50 border border-amber-200 text-amber-900 p-6 rounded-lg">
        <p className="font-semibold mb-1">Acceso restringido</p>
        <p className="text-sm">Esta sección requiere rol <b>SUPER_ADMIN</b>.</p>
      </div>
    );
  }

  const d: any = q.data?.data;
  const empresas: any[] = emp.data?.data || [];

  if (q.isLoading) return <div className="text-gray-500">Cargando el inventario…</div>;
  if (!d) return <div className="text-gray-500">Sin datos.</div>;

  const libres = d.pac.hayDato && !d.pac.ilimitado && d.pac.disponibles !== null
    ? Math.max(0, d.pac.disponibles - d.comprometidos.timbres)
    : null;

  const nivel = d.proyeccion?.nivel;
  const tonoLibre = nivel === 'URGENTE' ? 'rojo' : nivel === 'PRONTO' ? 'ambar' : 'verde';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-4xl font-bold text-gray-900 flex items-center gap-3">
          <Stamp size={22} /> Timbres
        </h1>
        <p className="text-gray-600 mt-1">
          Cuántos le quedan a la plataforma, a qué ritmo se gastan y cuándo hay que comprar más.
        </p>
      </div>

      {/* El PAC no contestó: se dice, no se inventa un saldo. */}
      {!d.pac.hayDato && (
        <div className="bg-amber-50 border border-amber-200 text-amber-900 p-4 rounded-lg flex gap-3">
          <AlertTriangle size={18} className="shrink-0 mt-0.5" />
          <div className="text-sm">
            <b>No se pudo leer el saldo del PAC.</b> {d.pac.error}
            <div className="mt-1">
              Lo que ves abajo es lo que NEXO tiene registrado, que sirve para el ritmo
              de consumo pero <b>no</b> dice cuántos timbres quedan en la cuenta.
            </div>
          </div>
        </div>
      )}

      {/* Aviso de compra. Sólo cuando hay con qué calcularlo. */}
      {d.proyeccion && nivel !== 'OK' && (
        <div className={`border p-4 rounded-lg flex gap-3 ${
          nivel === 'URGENTE' ? 'bg-rose-50 border-rose-200 text-rose-900'
                              : 'bg-amber-50 border-amber-200 text-amber-900'}`}>
          <TrendingDown size={18} className="shrink-0 mt-0.5" />
          <div className="text-sm">
            <b>{nivel === 'URGENTE' ? 'Compra timbres ya.' : 'Conviene ir comprando.'}</b>{' '}
            Al ritmo de los últimos meses ({num(d.consumo.promedioMensual)} al mes), lo libre
            alcanza <b>{d.proyeccion.mesesRestantes}</b> mes(es): se acabaría por{' '}
            <b>{etiquetaMes(d.proyeccion.seAcabaAprox)}</b>.
            {nivel === 'URGENTE' && ' Si se agotan, NINGUNA empresa puede timbrar.'}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Tarjeta
          titulo="Libres para gastar" tono={libres === null ? 'gris' : tonoLibre}
          valor={d.pac.ilimitado ? 'Ilimitado' : num(libres)}
          pie={libres === null ? 'Hace falta el saldo del PAC' : 'Lo que queda menos lo comprometido'}
        />
        <Tarjeta
          titulo="Quedan en el PAC"
          valor={d.pac.ilimitado ? 'Ilimitado' : num(d.pac.disponibles)}
          pie={`Según ${d.pac.proveedor}`}
        />
        <Tarjeta
          titulo="Comprometidos" valor={num(d.comprometidos.timbres)}
          pie={`${d.comprometidos.empresas} empresa(s) de prepago ya los pagaron`}
        />
        <Tarjeta
          titulo="Consumidos (total)" valor={num(d.consumo.total)}
          pie={`${num(d.consumo.facturas)} de facturas · ${num(d.consumo.nomina)} de nómina`}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <Tarjeta titulo="Este mes" valor={num(d.consumo.esteMes)} pie="Va corriendo" />
        <Tarjeta titulo="Mes pasado" valor={num(d.consumo.mesPasado)} pie="Mes completo" />
        <Tarjeta
          titulo="Ritmo" valor={`${num(d.consumo.promedioMensual)}/mes`}
          pie="Promedio de los últimos meses completos"
        />
      </div>

      {/* Lo que NEXO absorbe: timbres reales que no generan cobro. */}
      {d.facturable.sinCobro > 0 && (
        <div className="bg-sky-50 border border-sky-200 text-sky-900 p-4 rounded-lg flex gap-3">
          <Info size={18} className="shrink-0 mt-0.5" />
          <div className="text-sm">
            De los {num(d.consumo.total)} timbres gastados, <b>{num(d.facturable.total)}</b> generan
            cobro y <b>{num(d.facturable.sinCobro)}</b> no: son los de empresas exentas, de prueba y
            cortesías. Esos los paga NEXO, pero cuestan timbres igual.
          </div>
        </div>
      )}

      {/* Consumo mes a mes */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 font-semibold text-gray-800">
          Consumo mes a mes
        </div>
        {d.consumo.porMes.length === 0 ? (
          <div className="p-6 text-gray-500 text-sm">Todavía no hay timbres registrados.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Mes</th>
                <th className="text-right px-4 py-2 font-medium">Facturas</th>
                <th className="text-right px-4 py-2 font-medium">Nómina</th>
                <th className="text-right px-4 py-2 font-medium">Total</th>
                <th className="px-4 py-2" />
              </tr>
            </thead>
            <tbody>
              {d.consumo.porMes.map((m: any) => {
                const tope = Math.max(...d.consumo.porMes.map((x: any) => x.total), 1);
                return (
                  <tr key={m.mes} className="border-t border-gray-100">
                    <td className="px-4 py-2">{etiquetaMes(m.mes)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{num(m.facturas)}</td>
                    <td className="px-4 py-2 text-right tabular-nums">{num(m.nomina)}</td>
                    <td className="px-4 py-2 text-right tabular-nums font-semibold">{num(m.total)}</td>
                    <td className="px-4 py-2 w-1/3">
                      <div className="h-2 bg-gray-100 rounded">
                        <div className="h-2 bg-sky-500 rounded"
                             style={{ width: `${Math.round((m.total / tope) * 100)}%` }} />
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Quién gasta */}
      <div className="bg-white border border-gray-200 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-gray-200 font-semibold text-gray-800 flex items-center gap-2">
          <Building2 size={16} /> Quién gastó más este mes
        </div>
        {empresas.length === 0 ? (
          <div className="p-6 text-gray-500 text-sm">Nadie ha timbrado este mes.</div>
        ) : (
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-gray-600">
              <tr>
                <th className="text-left px-4 py-2 font-medium">Empresa</th>
                <th className="text-left px-4 py-2 font-medium">RFC</th>
                <th className="text-right px-4 py-2 font-medium">Timbres</th>
                <th className="text-right px-4 py-2 font-medium">Prepago</th>
              </tr>
            </thead>
            <tbody>
              {empresas.map((e: any) => (
                <tr key={e.id} className="border-t border-gray-100">
                  <td className="px-4 py-2">{e.business_name}</td>
                  <td className="px-4 py-2 font-mono text-xs">{e.rfc}</td>
                  <td className="px-4 py-2 text-right tabular-nums font-semibold">{num(e.timbres)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-gray-500">
                    {e.prepago > 0 ? num(e.prepago) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <p className="text-xs text-gray-500">
        Los timbres se compran en el panel del PAC. Esta pantalla sólo mira el inventario.
      </p>
    </div>
  );
}

export default AdminTimbresPage;
