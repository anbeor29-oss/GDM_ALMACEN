/**
 * Super Admin → Herramientas de integridad contable · Normalizador del catálogo.
 *
 * SE TRABAJA EMPRESA POR EMPRESA. Cada contribuyente tiene su propio catálogo y
 * su propia estructura; no hay una corrección que valga para todos, y un botón
 * que las tocara todas a la vez sería justo lo que no se debe construir.
 *
 * Por eso la entrada es la LISTA ALFABÉTICA de empresas, con el estado de cada
 * una a la vista. Salen TODAS, también las que no tienen catálogo: una lista que
 * esconde a las que «no aplican» obliga a adivinar si la empresa que falta está
 * bien o es que no se miró.
 *
 * LA PREGUNTA QUE CONTESTA. ¿La máscara configurada de esta empresa es la que de
 * verdad usa su catálogo? Cuando no lo es, las cuentas NUEVAS se numeran con una
 * estructura que no es la del contribuyente, y nadie se entera hasta que el
 * catálogo está mezclado.
 *
 * ── LAS CORRECCIONES, Y POR QUÉ SON TRES BOTONES Y NO UNO ──────────────────
 * Diagnosticar no modifica nada. Corregir sí, y cada corrección tiene su propio
 * riesgo, así que cada una se simula y se aprueba por separado:
 *
 *   1. LA MÁSCARA     — arregla el futuro. No toca ningún código.
 *   2. LOS CÓDIGOS    — arregla el pasado. Reescribe códigos ya guardados.
 *   3. EL SEPARADOR   — punto ↔ guion en todo el catálogo.
 *
 * Un solo botón que hiciera las tres obligaría a aceptar la más arriesgada para
 * conseguir la más inofensiva. NINGUNO ejecuta sin que antes se haya simulado:
 * el botón azul no existe hasta que hay plan, y dice el número.
 */
import { useState, useMemo, ReactNode } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import {
  Ruler, AlertTriangle, CheckCircle2, HelpCircle, Building2, ArrowRight,
  Replace, Loader2, Search, X, ListChecks, ListOrdered, Upload, Merge,
} from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';

type Estado = 'COINCIDE' | 'DISCREPA' | 'SIN_CONFIGURAR' | 'NO_DEDUCIBLE'
  | 'POCAS_CUENTAS' | 'SIN_CATALOGO';

interface Fila {
  companyId: string; rfc: string; nombre: string; inicial: string;
  cuentas: number; configurada: string | null; deducida: string | null;
  certeza: number; confiable: boolean; separador: string | null;
  estado: Estado; diagnosticable: boolean;
}

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

/* El sello de cada empresa. `pide` marca las que requieren una decisión: son
 * las que se cuentan arriba, para que el número grande signifique algo. */
const SELLO: Record<Estado, { texto: string; clase: string; pide: boolean }> = {
  DISCREPA:       { texto: 'NO coincide',    clase: 'bg-red-100 text-red-800 border-red-300',           pide: true  },
  SIN_CONFIGURAR: { texto: 'Sin configurar', clase: 'bg-amber-100 text-amber-800 border-amber-300',     pide: true  },
  COINCIDE:       { texto: 'Coincide',       clase: 'bg-emerald-100 text-emerald-800 border-emerald-300', pide: false },
  NO_DEDUCIBLE:   { texto: 'No deducible',   clase: 'bg-gray-100 text-gray-700 border-gray-300',        pide: false },
  POCAS_CUENTAS:  { texto: 'Pocas cuentas',  clase: 'bg-gray-100 text-gray-500 border-gray-300',        pide: false },
  SIN_CATALOGO:   { texto: 'Sin catálogo',   clase: 'bg-gray-50 text-gray-400 border-gray-200',        pide: false },
};

/** Pestañas tipo Excel: inactiva verde claro, activa azul. */
const claseOpcion = (activa: boolean) =>
  `px-4 py-2 text-sm font-medium border border-b-0 rounded-t-md -mb-px transition-colors ${
    activa
      ? 'bg-blue-600 text-white border-blue-600'
      : 'bg-green-50 text-green-900 border-green-200 hover:bg-green-100'
  }`;

const CLASE_TEXTO: Record<string, string> = {
  SIN_SEPARADOR:      'Dígitos pegados',
  SEPARADOR_DISTINTO: 'Separador distinto',
  SEGMENTO_DE_MAS:    'Segmento de más',
  ANCHO_DISTINTO:     'Ancho distinto',
  NO_NUMERICO:        'No numérico',
};

/** Sin acentos y en mayúscula, para que buscar «demostracion» encuentre
 *  «DEMOSTRACIÓN». Nadie escribe los acentos en un buscador. */
const sinAcentos = (s: string) =>
  String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();

/** El mensaje que de verdad dijo el servidor, para cualquier fallo. */
const loQueDijo = (e: any, siNo: string): string =>
  e?.response?.data?.message || e?.message || siNo;

/**
 * El mensaje que de verdad dijo el servidor al leer la lista.
 *
 * El 404 se explica aparte porque es el caso que MÁS va a pasar y el que peor
 * se adivina: al desplegar se sube el ZIP del frontend antes de que el backend
 * termine, la pantalla existe y la ruta todavía no. El error crudo diría
 * «Not Found» y parecería que no hay empresas.
 */
function porQueFallo(e: any): string {
  const s = e?.response?.status;
  if (s === 404) {
    return 'El servidor todavía no tiene esta herramienta: la pantalla ya se actualizó y el ' +
      'backend no. Espera a que termine de desplegarse y vuelve a intentar.';
  }
  if (s === 403) return 'Esta herramienta es sólo para el super administrador.';
  return loQueDijo(e, 'No se pudo leer la lista de empresas.');
}

export default function AdminNormalizador() {
  const { user } = useAuthStore();
  const [elegida, setElegida] = useState<Fila | null>(null);
  const [busca, setBusca] = useState('');

  const barrido = useQuery({
    queryKey: ['normalizador-barrido'],
    queryFn: () => api.normalizadorBarrido(),
    enabled: user?.role === 'SUPER_ADMIN',
  });

  const diag = useQuery({
    queryKey: ['normalizador-diag', elegida?.companyId],
    queryFn: () => api.normalizadorDiagnostico(elegida!.companyId),
    enabled: !!elegida,
  });

  if (user?.role !== 'SUPER_ADMIN') {
    return <div className="p-6 text-sm text-gray-600">Esta herramienta es sólo para el super administrador.</div>;
  }

  const filas: Fila[] = barrido.data?.data || [];
  const d = diag.data?.data;

  /* Filtrado y agrupado por letra. Se recalcula solo cuando cambia algo. */
  const { grupos, letras, visibles } = useMemo(() => {
    const q = sinAcentos(busca).trim();
    const vis = q
      ? filas.filter((f) => sinAcentos(f.nombre).includes(q) || sinAcentos(f.rfc).includes(q))
      : filas;
    const g = new Map<string, Fila[]>();
    for (const f of vis) {
      if (!g.has(f.inicial)) g.set(f.inicial, []);
      g.get(f.inicial)!.push(f);
    }
    return { grupos: g, letras: [...g.keys()], visibles: vis };
  }, [filas, busca]);

  const pendientes = filas.filter((f) => SELLO[f.estado]?.pide).length;

  return (
    <div className="p-6 max-w-[1200px] space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
          <Ruler className="w-5 h-5 text-blue-600" />
          Normalizador del catálogo
        </h1>
        <p className="text-sm text-gray-600 mt-1">
          Herramientas de integridad contable. Se trabaja <strong>empresa por empresa</strong>:
          cada contribuyente tiene su catálogo y su estructura.
        </p>
      </div>

      {/* ── La lista de empresas ────────────────────────────────── */}
      <div>
        <div className="flex items-end gap-1">
          <div className={claseOpcion(true)}>Empresas</div>
        </div>
        <div className="border border-blue-600 rounded-b-md rounded-tr-md bg-white p-4">

          {barrido.isLoading && <div className="text-sm text-gray-500">Leyendo los catálogos…</div>}

          {/* El error DICE qué pasó, y se muestra solo (no junto al vacío). */}
          {barrido.isError && (
            <div className="flex items-start gap-2 text-sm rounded-md border border-red-200 bg-red-50 p-3 text-red-900">
              <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
              <div>
                <div className="font-medium">No se pudo leer la lista de empresas.</div>
                <div className="text-xs mt-1 font-mono">{porQueFallo(barrido.error)}</div>
                <button onClick={() => barrido.refetch()} className="text-xs underline mt-2">
                  Reintentar
                </button>
              </div>
            </div>
          )}

          {!barrido.isLoading && !barrido.isError && (
            <>
              {/* Buscador + índice de letras */}
              <div className="flex items-center gap-3 flex-wrap mb-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-2 top-2.5" />
                  <input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar por nombre o RFC…"
                    className="text-sm border border-gray-300 rounded pl-8 pr-7 py-1.5 w-64 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  {busca && (
                    <button onClick={() => setBusca('')} className="absolute right-2 top-2.5 text-gray-400 hover:text-gray-700">
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* El abecedario. Las letras sin empresa salen apagadas, para que
                    se vea de un golpe dónde hay y dónde no. */}
                <div className="flex flex-wrap gap-0.5">
                  {'ABCDEFGHIJKLMNÑOPQRSTUVWXYZ#'.split('').map((L) => {
                    const hay = letras.includes(L);
                    return (
                      <button
                        key={L}
                        disabled={!hay}
                        onClick={() => document.getElementById(`letra-${L}`)
                          ?.scrollIntoView({ behavior: 'smooth', block: 'center' })}
                        className={`w-6 h-6 text-xs rounded ${
                          hay ? 'text-blue-700 hover:bg-blue-50 font-medium' : 'text-gray-300 cursor-default'}`}
                      >
                        {L}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* El resumen, sólo si hay algo que decidir. */}
              {!busca && (
                <div className={`mb-3 text-sm rounded-md p-3 border ${
                  pendientes
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
                  {pendientes ? (
                    <>
                      <strong>{pendientes} de {filas.length} empresa(s)</strong> están numerando sus
                      cuentas nuevas con una estructura que no es la de su catálogo. Las cuentas que
                      ya existen no se tocan; el problema es la <em>próxima</em> que se dé de alta.
                    </>
                  ) : (
                    <>Ninguna empresa tiene la máscara en conflicto con su catálogo.</>
                  )}
                </div>
              )}

              {!visibles.length && (
                <div className="text-sm text-gray-500 py-6 text-center">
                  {busca
                    ? <>Ninguna empresa coincide con «{busca}».</>
                    : <>No hay empresas registradas.</>}
                </div>
              )}

              {/* Las empresas, por letra. */}
              {letras.map((L) => (
                <div key={L} id={`letra-${L}`} className="mb-4">
                  <div className="text-xs font-bold text-gray-400 border-b border-gray-200 pb-1 mb-1">
                    {L}
                  </div>
                  {grupos.get(L)!.map((f) => {
                    const sel = elegida?.companyId === f.companyId;
                    return (
                      <div
                        key={f.companyId}
                        className={`flex items-center gap-3 py-2 px-2 rounded ${
                          sel ? 'bg-blue-50 ring-1 ring-blue-300' : 'hover:bg-gray-50'}`}
                      >
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-gray-900 truncate">{f.nombre}</div>
                          <div className="text-xs text-gray-500 font-mono">{f.rfc}</div>
                        </div>

                        <div className="text-xs text-gray-500 tabular-nums w-20 text-right">
                          {f.cuentas ? `${f.cuentas.toLocaleString('es-MX')} ctas` : '—'}
                        </div>

                        <div className="text-xs font-mono w-44 text-right">
                          {f.deducida ? (
                            <>
                              <span className="text-gray-400">{f.configurada || '(ninguna)'}</span>
                              <span className="text-gray-300 mx-1">→</span>
                              <span className="font-semibold text-gray-900">{f.deducida}</span>
                            </>
                          ) : <span className="text-gray-300">—</span>}
                        </div>

                        <span className={`text-xs px-2 py-0.5 rounded border w-28 text-center ${SELLO[f.estado].clase}`}>
                          {SELLO[f.estado].texto}
                        </span>

                        <div className="w-28 text-right">
                          {f.diagnosticable ? (
                            <button
                              onClick={() => setElegida(sel ? null : f)}
                              className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1"
                            >
                              {sel ? 'Cerrar' : 'Diagnosticar'}
                              {!sel && <ArrowRight className="w-3 h-3" />}
                            </button>
                          ) : (
                            <span className="text-xs text-gray-400">
                              {f.estado === 'SIN_CATALOGO' ? 'sin catálogo' : 'muy pocas'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

              <p className="text-xs text-gray-500 mt-2">
                La columna del medio es <strong>la máscara configurada → la que el catálogo usa
                de verdad</strong>. Por debajo del 90% de certeza no se señalan irregularidades:
                medirlas contra una máscara dudosa sólo llenaría la pantalla de falsos.
              </p>
            </>
          )}
        </div>
      </div>


      {/* ── Diagnóstico de una empresa ──────────────────────────────── */}
      {elegida && (
        <div>
          <div className="flex items-end gap-1">
            <div className={claseOpcion(true)}>
              <Building2 className="w-4 h-4 inline mr-1 -mt-0.5" />
              {elegida.rfc}
            </div>
            <button onClick={() => setElegida(null)} className={claseOpcion(false)}>
              Cerrar
            </button>
          </div>
          <div className="border border-blue-600 rounded-b-md rounded-tr-md bg-white p-4 space-y-4">
            {diag.isLoading && <div className="text-sm text-gray-500">Revisando el catálogo…</div>}
            {diag.isError && (
              <div className="text-sm text-red-700">
                {loQueDijo(diag.error, 'No se pudo diagnosticar.')}
              </div>
            )}

            {d && (
              <>
                {/* Los avisos van primero: son lo accionable. */}
                {d.avisos?.map((a: string, i: number) => (
                  <div key={i} className="flex items-start gap-2 text-sm rounded-md border border-amber-200 bg-amber-50 p-3 text-amber-900">
                    <AlertTriangle className="w-4 h-4 mt-0.5 flex-shrink-0" />
                    <span>{a}</span>
                  </div>
                ))}

                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                  <Dato titulo="Cuentas activas" valor={d.totalCuentas.toLocaleString('es-MX')} />
                  <Dato titulo="Estructura que usa" valor={d.mascaraDeducida.mascara || '—'} mono />
                  <Dato titulo="Configurada" valor={d.mascaraConfigurada || '(ninguna)'} mono
                    tono={d.mascaraDiscrepa || !d.mascaraConfigurada ? 'ambar' : 'verde'} />
                  <Dato titulo="Certeza"
                    valor={`${Math.round(d.mascaraDeducida.certeza * 100)}%`}
                    tono={d.mascaraDeducida.confiable ? 'verde' : 'ambar'} />
                </div>

                {/* Hallazgos */}
                {d.mascaraDeducida.confiable && (
                  d.hallazgos.length ? (
                    <div>
                      <h3 className="text-sm font-semibold text-gray-900 mb-2">
                        {d.hallazgos.length} cuenta(s) no siguen la estructura
                      </h3>
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="text-left text-xs uppercase text-gray-500 border-b">
                            <th className="py-2 pr-3">Código</th>
                            <th className="py-2 pr-3">Nombre</th>
                            <th className="py-2 pr-3">Qué pasa</th>
                            <th className="py-2 pr-3">Cómo iría</th>
                          </tr>
                        </thead>
                        <tbody>
                          {d.hallazgos.map((h: any) => (
                            <tr key={h.cuentaId} className="border-b last:border-0">
                              <td className="py-2 pr-3 font-mono text-xs">{h.codigo}</td>
                              <td className="py-2 pr-3 text-xs truncate max-w-[220px]">{h.nombre}</td>
                              <td className="py-2 pr-3 text-xs">
                                <span className="font-medium">{CLASE_TEXTO[h.clase] || h.clase}</span>
                                <div className="text-gray-500">{h.explicacion}</div>
                              </td>
                              <td className="py-2 pr-3 font-mono text-xs">
                                {h.propuesta
                                  ? <span className="text-emerald-700 font-semibold">{h.propuesta}</span>
                                  : <span className="text-gray-400 font-sans italic">hay que decidirlo a mano</span>}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="flex items-start gap-2 text-sm rounded-md border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
                      <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
                      <span>
                        Las {d.totalCuentas.toLocaleString('es-MX')} cuentas siguen la estructura
                        «{d.mascaraDeducida.mascara}». El catálogo está limpio.
                      </span>
                    </div>
                  )
                )}

                {/* Periodos cerrados: el riesgo de normalizar sin reabrir. */}
                {!!d.periodosCerrados?.length && (
                  <div className="text-sm rounded-md border border-gray-200 bg-gray-50 p-3">
                    <div className="font-medium text-gray-900 mb-1">
                      Periodos cerrados con pólizas ({d.periodosCerrados.length})
                    </div>
                    <div className="text-xs text-gray-600">
                      {d.periodosCerrados.slice(0, 12).map((p: any) => `${MESES[p.mes]} ${p.anio}`).join(' · ')}
                      {d.periodosCerrados.length > 12 && ` y ${d.periodosCerrados.length - 12} más`}
                    </div>
                  </div>
                )}

                {/* Huecos: informativo, nunca motivo para renumerar. */}
                {!!d.huecos?.length && (
                  <div className="text-sm rounded-md border border-gray-200 bg-gray-50 p-3">
                    <div className="font-medium text-gray-900 mb-1 flex items-center gap-1">
                      Dónde caería la próxima cuenta
                      <HelpCircle className="w-3.5 h-3.5 text-gray-400" />
                    </div>
                    <div className="text-xs text-gray-600 mb-2">
                      Las series con hueco. Es informativo: <strong>no se renumeran cuentas
                      válidas</strong> sólo para cerrar un salto.
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {d.huecos.slice(0, 15).map((h: any) => (
                        <span key={h.serie} className="text-xs font-mono bg-white border border-gray-200 rounded px-2 py-1">
                          {h.primerLibre}
                          <span className="text-gray-400 font-sans"> ({h.ocupados} ocupadas)</span>
                        </span>
                      ))}
                    </div>
                  </div>
                )}

                {/* ── LAS CORRECCIONES ───────────────────────────────────
                    Cada una se simula aparte y se aprueba aparte. Ver la
                    cabecera del archivo: un botón único obligaría a aceptar la
                    más arriesgada para conseguir la más inofensiva. */}
                <div className="pt-1">
                  <h3 className="text-sm font-semibold text-gray-900 mb-2">Correcciones</h3>
                  <div className="space-y-3">
                    <PanelMascara
                      companyId={d.empresa.id}
                      actual={d.mascaraConfigurada}
                      propuesta={d.mascaraDeducida.mascara}
                    />
                    <PanelCodigos companyId={d.empresa.id} />
                    <PanelSerie companyId={d.empresa.id} />
                    <PanelLista companyId={d.empresa.id} />
                    {d.mascaraDeducida.confiable && (
                      <PanelSeparador
                        companyId={d.empresa.id}
                        de={d.mascaraDeducida.separador}
                        a={d.mascaraDeducida.separador === '-' ? '.' : '-'}
                      />
                    )}
                  </div>
                </div>

                {/* La evidencia, para poder darle la razón o quitársela. */}
                <details className="text-xs text-gray-600">
                  <summary className="cursor-pointer hover:text-gray-900">
                    Cómo se dedujo «{d.mascaraDeducida.mascara || '—'}»
                  </summary>
                  <div className="mt-2 space-y-1 pl-3 border-l-2 border-gray-200">
                    <div>
                      <strong>Separadores vistos:</strong>{' '}
                      {d.mascaraDeducida.evidencia.separadores.map((s: any) =>
                        `${s.sep === '' ? 'sin separador' : `«${s.sep}»`}: ${s.cuentas}`).join(' · ')}
                    </div>
                    {d.mascaraDeducida.evidencia.porSegmento.map((p: any) => (
                      <div key={p.posicion}>
                        <strong>Segmento {p.posicion}:</strong> {p.ancho} dígito(s), en {p.cuentas} cuenta(s)
                        {p.otros?.length ? ` — otras longitudes vistas: ${p.otros.join(', ')}` : ''}
                      </div>
                    ))}
                    {!!d.mascaraDeducida.evidencia.ejemplos.length && (
                      <div>
                        <strong>No encajan:</strong>{' '}
                        <span className="font-mono">{d.mascaraDeducida.evidencia.ejemplos.join(', ')}</span>
                      </div>
                    )}
                  </div>
                </details>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Dato({ titulo, valor, pie, tono = 'gris', mono }: {
  titulo: string; valor: string; pie?: string; tono?: 'gris' | 'verde' | 'ambar'; mono?: boolean;
}) {
  const tonos = {
    gris:  'bg-white border-gray-200',
    verde: 'bg-emerald-50 border-emerald-200',
    ambar: 'bg-amber-50 border-amber-200',
  };
  return (
    <div className={`rounded-lg border p-3 ${tonos[tono]}`}>
      <div className="text-xs text-gray-500">{titulo}</div>
      <div className={`text-lg font-semibold text-gray-900 ${mono ? 'font-mono' : ''}`}>{valor}</div>
      {pie && <div className="text-xs text-gray-500 mt-0.5">{pie}</div>}
    </div>
  );
}

/* ═══════════════════ La cáscara común de una corrección ═══════════════════ */

/**
 * SIMULAR ES OBLIGATORIO, y no por trámite: la simulación es la que detecta los
 * códigos de destino ya ocupados y cuenta las referencias por texto que hay que
 * reescribir. Sin ella, el choque lo descubre la restricción de unicidad a media
 * lista y el error no dice cuál de las 548 cuentas fue.
 *
 * Por eso esta caja sólo sabe hacer una cosa: enseñar el botón de simular, y
 * dejar sitio debajo para lo que la simulación devuelva. El botón de EJECUTAR lo
 * pone el panel concreto, dentro de ese hueco, y sólo cuando hay plan.
 */
function Caja({ icono, titulo, descripcion, onSimular, simulando, errorSim, children }: {
  icono: ReactNode; titulo: string; descripcion: ReactNode;
  onSimular: () => void; simulando: boolean; errorSim?: unknown; children?: ReactNode;
}) {
  return (
    <div className="rounded-md border border-gray-300 bg-gray-50 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="font-medium text-gray-900 flex items-center gap-2">
            {icono}
            {titulo}
          </div>
          <p className="text-xs text-gray-600 mt-1 max-w-xl">{descripcion}</p>
        </div>
        <button
          onClick={onSimular}
          disabled={simulando}
          className="flex-shrink-0 text-sm px-3 py-1.5 rounded border border-gray-400 bg-white hover:bg-gray-100 disabled:opacity-50"
        >
          {simulando ? 'Simulando…' : 'Simular'}
        </button>
      </div>

      {!!errorSim && (
        <div className="mt-3 text-sm text-red-700">{loQueDijo(errorSim, 'No se pudo simular.')}</div>
      )}

      {children}
    </div>
  );
}

/** El botón azul. No se dibuja si no hay plan: lo decide quien lo usa. */
function BotonEjecutar({ texto, onClick, ocupado, nota, error }: {
  texto: string; onClick: () => void; ocupado: boolean; nota: string; error?: unknown;
}) {
  return (
    <>
      <div className="flex items-center gap-3 pt-1">
        <button
          onClick={onClick}
          disabled={ocupado}
          className="text-sm px-3 py-1.5 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-2"
        >
          {ocupado && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
          {texto}
        </button>
        <span className="text-xs text-gray-500">{nota}</span>
      </div>
      {!!error && (
        <div className="text-sm text-red-700">{loQueDijo(error, 'No se pudo ejecutar.')}</div>
      )}
    </>
  );
}

/** Los avisos que trae un plan. Son del servidor, no de la pantalla. */
const Avisos = ({ de }: { de: string[] }) => (
  <>
    {de.map((x, i) => (
      <div key={i} className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">
        {x}
      </div>
    ))}
  </>
);

const Listo = ({ children }: { children: ReactNode }) => (
  <div className="mt-3 flex items-start gap-2 text-sm rounded-md border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
    <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
    <div>{children}</div>
  </div>
);

/** Tras escribir, la lista y el diagnóstico tienen que volver a leerse: si no,
 *  la pantalla seguiría enseñando el problema que se acaba de arreglar. */
function useRefrescar() {
  const qc = useQueryClient();
  return () => {
    qc.invalidateQueries({ queryKey: ['normalizador-barrido'] });
    qc.invalidateQueries({ queryKey: ['normalizador-diag'] });
  };
}

/* ═══════════════════ 1. La máscara ═══════════════════ */

/**
 * Corrige el FUTURO: con qué estructura nacerá la próxima cuenta.
 *
 * Es la corrección más inofensiva —no toca ni un código existente, ni una
 * póliza— y a la vez la que más falta hace: mientras la máscara configurada sea
 * más corta que el catálogo, el motor que numera una cuenta nueva se rinde en
 * silencio con todas las cuentas largas.
 */
function PanelMascara({ companyId, actual, propuesta }: {
  companyId: string; actual: string | null; propuesta: string | null;
}) {
  const refrescar = useRefrescar();
  const [plan, setPlan] = useState<any>(null);
  const [hecho, setHecho] = useState<any>(null);

  const sim = useMutation({
    mutationFn: () => api.normalizadorSimularMascara(companyId),
    onSuccess: (r) => { setPlan(r.data); setHecho(null); },
  });
  const eje = useMutation({
    mutationFn: () => api.normalizadorAdoptarMascara(companyId, plan.huella),
    onSuccess: (r) => { setHecho(r.data); setPlan(null); refrescar(); },
  });

  return (
    <Caja
      icono={<Ruler className="w-4 h-4 text-gray-600" />}
      titulo={propuesta ? `Usar la estructura del catálogo: «${propuesta}»` : 'La estructura de la empresa'}
      descripcion={<>
        Hoy las cuentas nuevas nacen con <span className="font-mono">{actual || 'la genérica «#-##-##-###»'}</span>
        {propuesta && <> y el catálogo está escrito en <span className="font-mono">{propuesta}</span></>}.
        Esto <strong>no cambia ningún código</strong> ni ninguna póliza: sólo con qué
        estructura se numerará la próxima cuenta que se dé de alta.
      </>}
      onSimular={() => sim.mutate()}
      simulando={sim.isPending}
      errorSim={sim.isError ? sim.error : undefined}
    >
      {plan && (
        <div className="mt-3 border-t border-gray-300 pt-3 space-y-2">
          <div className="text-sm text-gray-900">
            De <span className="font-mono">{plan.actual || '(ninguna)'}</span> a{' '}
            <span className="font-mono font-semibold">{plan.propuesta || '—'}</span>, deducida de{' '}
            <strong>{plan.cuentas.toLocaleString('es-MX')}</strong> cuenta(s) con{' '}
            <strong>{Math.round(plan.certeza * 100)}%</strong> de certeza.
          </div>

          {/* El número que de verdad explica para qué sirve esto. */}
          {(plan.noCabenAhora > 0 || plan.noCabenDespues > 0) && (
            <div className="text-xs text-gray-700">
              Cuentas que no caben en la máscara:{' '}
              <strong className="text-red-700">{plan.noCabenAhora}</strong> ahora →{' '}
              <strong className="text-emerald-700">{plan.noCabenDespues}</strong> después.
            </div>
          )}

          <Avisos de={plan.avisos} />

          {plan.ejecutable && (
            <BotonEjecutar
              texto={`Usar «${plan.propuesta}» ahora`}
              onClick={() => eje.mutate()}
              ocupado={eje.isPending}
              nota="Un solo campo. Queda el rastro de cuál era antes."
              error={eje.isError ? eje.error : undefined}
            />
          )}
        </div>
      )}

      {hecho && (
        <Listo>
          Listo: la estructura pasó de <span className="font-mono">{hecho.antes || '(ninguna)'}</span> a{' '}
          <span className="font-mono font-semibold">{hecho.despues}</span>. Las{' '}
          {hecho.cuentas.toLocaleString('es-MX')} cuentas que ya existían no se tocaron.
        </Listo>
      )}
    </Caja>
  );
}

/* ═══════════════════ 2. Los códigos ═══════════════════ */

/**
 * Corrige el PASADO: reescribe los códigos que no siguen la estructura.
 *
 * SÓLO LOS INEQUÍVOCOS. El servidor descarta los que admiten más de una lectura
 * y los devuelve en `aMano`, que esta pantalla enseña aparte: verlos y no poder
 * tocarlos es la información, no la limitación.
 */
function PanelCodigos({ companyId }: { companyId: string }) {
  const refrescar = useRefrescar();
  const [plan, setPlan] = useState<any>(null);
  const [hecho, setHecho] = useState<any>(null);

  const sim = useMutation({
    mutationFn: () => api.normalizadorSimularCodigos(companyId),
    onSuccess: (r) => { setPlan(r.data); setHecho(null); },
  });
  const eje = useMutation({
    mutationFn: () => api.normalizadorNormalizarCodigos(companyId, plan.huella),
    onSuccess: (r) => { setHecho(r.data); setPlan(null); refrescar(); },
  });

  return (
    <Caja
      icono={<ListChecks className="w-4 h-4 text-gray-600" />}
      titulo="Poner los códigos irregulares en la estructura"
      descripcion={<>
        Reescribe los códigos que no siguen la estructura del catálogo, y <strong>sólo
        aquellos en los que hay una única lectura posible</strong>. Los que admiten
        varias se quedan como están: elegir una sería inventar la clasificación
        contable de esa cuenta.
      </>}
      onSimular={() => sim.mutate()}
      simulando={sim.isPending}
      errorSim={sim.isError ? sim.error : undefined}
    >
      {plan && (
        <div className="mt-3 border-t border-gray-300 pt-3 space-y-2">
          <div className="text-sm text-gray-900">
            <strong>{plan.cambios.length}</strong> código(s) se pueden corregir sin adivinar
            {plan.aMano.length > 0 && <> y <strong>{plan.aMano.length}</strong> hay que verlos a mano</>}.
          </div>

          {plan.cambios.length > 0 && (
            <div className="text-xs font-mono text-gray-600">
              {plan.cambios.slice(0, 4).map((c: any) => `${c.de} → ${c.a}`).join('   ·   ')}
              {plan.cambios.length > 4 && `   ·   y ${plan.cambios.length - 4} más`}
            </div>
          )}

          {plan.aMano.length > 0 && (
            <details className="text-xs text-gray-600">
              <summary className="cursor-pointer hover:text-gray-900">
                Las {plan.aMano.length} que se quedan, y por qué
              </summary>
              <div className="mt-1 space-y-1 pl-3 border-l-2 border-gray-200">
                {plan.aMano.slice(0, 25).map((h: any, i: number) => (
                  <div key={i}>
                    <span className="font-mono">{h.codigo}</span> — {h.explicacion}
                  </div>
                ))}
                {plan.aMano.length > 25 && <div>y {plan.aMano.length - 25} más</div>}
              </div>
            </details>
          )}

          <Avisos de={plan.avisos} />

          {!!plan.choques.length && (
            <div className="text-sm text-red-800 bg-red-50 border border-red-200 rounded p-3">
              <strong>No se puede ejecutar.</strong> Estos destinos están ocupados:
              <ul className="mt-1 ml-4 list-disc font-mono text-xs">
                {plan.choques.slice(0, 6).map((c: any, i: number) => (
                  <li key={i}>{c.de} → {c.a} — {c.ocupadoPor}</li>
                ))}
              </ul>
            </div>
          )}

          {plan.ejecutable && (
            <BotonEjecutar
              texto={`Corregir ${plan.cambios.length} código(s) ahora`}
              onClick={() => eje.mutate()}
              ocupado={eje.isPending}
              nota="Todo en una transacción. Queda el código anterior de cada cuenta."
              error={eje.isError ? eje.error : undefined}
            />
          )}
        </div>
      )}

      {hecho && (
        <Listo>
          Listo: <strong>{hecho.cuentas}</strong> código(s) corregidos
          {hecho.referencias > 0 && <> y <strong>{hecho.referencias}</strong> referencia(s) reenganchadas</>}.
          {!!hecho.detalle?.length && (
            <div className="text-xs mt-1 text-emerald-800">
              {hecho.detalle.map((x: any) => `${x.tabla}.${x.columna}: ${x.filas}`).join(' · ')}
            </div>
          )}
        </Listo>
      )}
    </Caja>
  );
}

/* ═══════════════════ 3. El separador ═══════════════════ */

/** Cambiar el separador del catálogo: `105.01` → `105-01`. */
/**
 * RENUMERAR UNA FAMILIA ENTERA.
 *
 * Es la corrección más fuerte de las cuatro y por eso pide los datos a mano: no
 * adivina qué familia hay que ordenar ni dónde debe aterrizar. El caso que la
 * pidió: unos proveedores repartidos entre `2-10-00-100` y `2-10-09-900` que
 * deben quedar en `2-10-05-001`, `002`, `003`…
 */
/**
 * RENUMERAR SEGÚN UNA LISTA REVISADA A MANO.
 *
 * El panel de la serie CALCULA el destino. Este lo recibe: se exporta el
 * catálogo a Excel, se añade una columna con el código que debe quedar, y se
 * sube. Para un catálogo que creció a lo largo de los años —proveedores en
 * `2-0-00-00-001`, otros en `2-1-00-37`, alguno ya en `2-10-05-001`— cuál va con
 * cuál lo sabe quien lleva la contabilidad, no una regla.
 */
function PanelLista({ companyId }: { companyId: string }) {
  const refrescar = useRefrescar();
  const [archivo, setArchivo] = useState<File | null>(null);
  const [concentradoras, setConcentradoras] = useState(false);
  const [fusiones, setFusiones] = useState(false);
  const [plan, setPlan] = useState<any>(null);
  const [hecho, setHecho] = useState<any>(null);

  const op = () => ({ incluirConcentradoras: concentradoras, permitirFusiones: fusiones });

  const sim = useMutation({
    mutationFn: () => api.normalizadorSimularLista(companyId, archivo as File, op()),
    onSuccess: (r) => { setPlan(r.data); setHecho(null); },
  });
  const eje = useMutation({
    mutationFn: () => api.normalizadorRenumerarLista(companyId, plan.pares, plan.huella, op()),
    onSuccess: (r) => { setHecho(r.data); setPlan(null); refrescar(); },
  });

  const casilla = (puesta: boolean, set: (v: boolean) => void, texto: string, ayuda: string) => (
    <label className="flex items-start gap-1.5 text-[11px] text-gray-700" title={ayuda}>
      <input type="checkbox" checked={puesta} className="mt-0.5"
        onChange={(e) => { set(e.target.checked); setPlan(null); }} />
      <span>{texto}</span>
    </label>
  );

  return (
    <Caja
      icono={<Upload className="w-4 h-4 text-gray-600" />}
      titulo="Renumerar según una lista (hoja de cálculo)"
      descripcion={<>
        Exporta el catálogo a Excel, añade una columna con el código que debe
        quedar en cada renglón, y súbelo aquí. <strong>Nada se calcula</strong>: se
        aplica lo que diga la hoja, después de comprobar renglón por renglón que
        se puede. Lo que sólo cambia de código <strong>no mueve ni un importe</strong> —
        la póliza apunta a la cuenta por su identificador interno—; lo que cae
        sobre una cuenta que ya existe es otra cosa y se avisa aparte.
      </>}
      onSimular={() => archivo && sim.mutate()}
      simulando={sim.isPending}
      errorSim={sim.isError ? sim.error : undefined}
    >
      <div className="mt-3 space-y-2">
        <input type="file" accept=".xlsx,.xls,.csv"
          onChange={(e) => { setArchivo(e.target.files?.[0] || null); setPlan(null); setHecho(null); }}
          className="block w-full text-xs text-gray-700 file:mr-2 file:py-1 file:px-2
                     file:rounded file:border file:border-gray-400 file:bg-white file:text-xs
                     file:cursor-pointer hover:file:bg-gray-100" />
        {!archivo && <p className="text-[11px] text-gray-400">Elige la hoja para poder simular.</p>}
        <div className="flex flex-col gap-1">
          {casilla(concentradoras, setConcentradoras,
            'Mover también las cuentas que agrupan a otras',
            'Por omisión se quedan fuera: moverlas deja a sus hijas colgando de un codigo que ya no existe.')}
          {casilla(fusiones, setFusiones,
            'Permitir fusionar cuando el código nuevo ya lo usa otra cuenta',
            'Lleva los cargos y abonos de una cuenta a la otra y desactiva la que se vacia. No se deshace.')}
        </div>
      </div>

      {plan && (
        <div className="mt-3 border-t border-gray-300 pt-3 space-y-2">
          <div className="text-sm text-gray-900 flex flex-wrap gap-x-3 gap-y-1">
            <span><strong>{plan.cambios.length}</strong> se renumeran</span>
            {plan.fusiones.length > 0 && (
              <span className={fusiones ? 'text-amber-700' : 'text-gray-400'}>
                · <strong>{plan.fusiones.length}</strong> se fusionarían
              </span>
            )}
            {plan.concentradoras.length > 0 && (
              <span className="text-gray-500">· {plan.concentradoras.length} agrupan a otras</span>
            )}
            {plan.noEncontradas.length > 0 && (
              <span className="text-rose-700">· {plan.noEncontradas.length} no están en el catálogo</span>
            )}
            {plan.rechazados.length > 0 && (
              <span className="text-rose-700">· {plan.rechazados.length} no se pueden leer</span>
            )}
          </div>

          {plan.cambios.length > 0 && (
            <div className="max-h-64 overflow-auto rounded border border-gray-200 bg-white">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 border-b text-gray-600 sticky top-0">
                  <tr><th className="px-2 py-1 text-left">Hoy</th><th className="px-2 py-1" />
                    <th className="px-2 py-1 text-left">Queda</th>
                    <th className="px-2 py-1 text-left">Cuenta</th>
                    <th className="px-2 py-1 text-right">Partidas</th></tr>
                </thead>
                <tbody className="divide-y">
                  {plan.cambios.map((c: any) => (
                    <tr key={c.id}>
                      <td className="px-2 py-1 font-mono text-gray-500">{c.de}</td>
                      <td className="px-2 py-1 text-gray-400"><ArrowRight className="w-3 h-3" /></td>
                      <td className="px-2 py-1 font-mono font-semibold text-gray-900">{c.a}</td>
                      <td className="px-2 py-1 text-gray-700 truncate max-w-[16rem]">{c.nombre}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-gray-500">{c.movimientos || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {plan.fusiones.length > 0 && (
            <div className="rounded border border-amber-300 bg-amber-50 p-2">
              <div className="text-xs font-medium text-amber-900 flex items-center gap-1">
                <Merge className="w-3.5 h-3.5" />
                {plan.fusiones.length} cuenta(s) caen sobre una que ya existe
              </div>
              <table className="w-full text-[11px] mt-1">
                <tbody>
                  {plan.fusiones.map((f: any) => (
                    <tr key={f.id}>
                      <td className="pr-2 font-mono text-gray-600">{f.de}</td>
                      <td className="pr-1 text-gray-700 truncate max-w-[10rem]">{f.nombre}</td>
                      <td className="px-1 text-amber-700">→</td>
                      <td className="pr-2 font-mono text-gray-900">{f.a}</td>
                      <td className="text-gray-700 truncate max-w-[10rem]">{f.nombreDestino}</td>
                      <td className="text-right tabular-nums text-gray-500">{f.movimientos || 0} part.</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11px] text-amber-800 mt-1">
                {fusiones
                  ? 'Se van a llevar los cargos y los abonos a la cuenta que queda, y la de origen se desactiva. La balanza sigue cuadrando, pero esto no se deshace.'
                  : 'No se van a tocar: marca la casilla de arriba si de verdad hay que fusionarlas.'}
              </p>
            </div>
          )}

          {plan.noEncontradas.length > 0 && (
            <div className="text-[11px] text-rose-700">
              <strong>No están en el catálogo:</strong>{' '}
              {plan.noEncontradas.slice(0, 6).map((n: any) => n.de).join(', ')}
              {plan.noEncontradas.length > 6 && ` y ${plan.noEncontradas.length - 6} más`}.
            </div>
          )}

          {plan.rechazados.length > 0 && (
            <div className="text-[11px] text-rose-700 space-y-0.5">
              {plan.rechazados.slice(0, 5).map((r: any, i: number) => (
                <div key={i}>Fila {r.fila}: {r.motivo}</div>
              ))}
              {plan.rechazados.length > 5 && <div>y {plan.rechazados.length - 5} más…</div>}
            </div>
          )}

          <Avisos de={plan.avisos} />

          {plan.ejecutable && (
            <BotonEjecutar
              texto={`Aplicar: ${plan.cambios.length} renumeradas` +
                (fusiones && plan.fusiones.length ? ` y ${plan.fusiones.length} fusionadas` : '')}
              onClick={() => eje.mutate()}
              ocupado={eje.isPending}
              nota="En una sola transaccion: el catalogo, la configuracion que guarda el codigo como texto y el rastro de cada cambio. Si algo falla, no se aplica nada."
              error={eje.isError ? eje.error : undefined}
            />
          )}
        </div>
      )}

      {hecho && (
        <Listo>
          Se renumeraron <strong>{hecho.renumeradas}</strong> cuenta(s)
          {hecho.fusionadas > 0 && <> · <strong>{hecho.fusionadas}</strong> fusionada(s)
            con <strong>{hecho.partidasMovidas}</strong> partida(s) trasladada(s)</>}
          {hecho.referencias > 0 && <> · <strong>{hecho.referencias}</strong> referencia(s) actualizadas</>}.
        </Listo>
      )}
    </Caja>
  );
}

function PanelSerie({ companyId }: { companyId: string }) {
  const refrescar = useRefrescar();
  const [prefijo, setPrefijo] = useState('');
  const [base, setBase] = useState('');
  const [desde, setDesde] = useState('1');
  const [agrupador, setAgrupador] = useState('');
  const [plan, setPlan] = useState<any>(null);
  const [hecho, setHecho] = useState<any>(null);

  const op = () => ({ prefijo: prefijo.trim(), base: base.trim(), desde: Number(desde) || 1, agrupador: agrupador.trim() });

  const sim = useMutation({
    mutationFn: () => api.normalizadorSimularSerie(companyId, op()),
    onSuccess: (r) => { setPlan(r.data); setHecho(null); },
  });
  const eje = useMutation({
    mutationFn: () => api.normalizadorRenumerarSerie(companyId, op(), plan.huella),
    onSuccess: (r) => { setHecho(r.data); setPlan(null); refrescar(); },
  });

  const campo = (etiqueta: string, valor: string, set: (v: string) => void, ejemplo: string, ayuda: string) => (
    <label className="block">
      <span className="text-[11px] text-gray-600">{etiqueta}</span>
      <input value={valor} onChange={(e) => { set(e.target.value); setPlan(null); }}
        placeholder={ejemplo} title={ayuda}
        className="w-full mt-0.5 px-2 py-1 text-sm font-mono border border-gray-300 rounded" />
    </label>
  );

  return (
    <Caja
      icono={<ListOrdered className="w-4 h-4 text-gray-600" />}
      titulo="Ordenar una familia de cuentas (proveedores, clientes...)"
      descripcion={<>
        Toma las cuentas de movimiento que cuelgan de un prefijo y las deja
        consecutivas bajo una subcuenta: <span className="font-mono">001</span>,{' '}
        <span className="font-mono">002</span>, <span className="font-mono">003</span>…
        de una en una. <strong>No mueve ninguna partida</strong>: las pólizas apuntan a
        la cuenta por su identificador interno, así que importes, fechas, UUID y saldos
        quedan igual. Lo que cambia es la etiqueta, y con ella la configuración que la
        guarda como texto.
      </>}
      onSimular={() => sim.mutate()}
      simulando={sim.isPending}
      errorSim={sim.isError ? sim.error : undefined}
    >
      <div className="mt-3 grid grid-cols-2 md:grid-cols-4 gap-2">
        {campo('Cuentas que cuelgan de', prefijo, setPrefijo, '2-10',
          'Entran las cuentas de MOVIMIENTO que empiezan asi. Las concentradoras y la madre se quedan.')}
        {campo('Aterrizan bajo', base, setBase, '2-10-05',
          'La subcuenta destino. Debe ser un nivel entero de la mascara, con sitio para un segmento mas.')}
        {campo('Desde el numero', desde, setDesde, '1', 'El primero de la secuencia. Normalmente 1.')}
        {campo('Agrupador SAT', agrupador, setAgrupador, '201.01',
          'Se pone SOLO a las que no tienen ninguno. Si una ya tiene otro distinto, se avisa y NO se cambia.')}
      </div>

      {plan && (
        <div className="mt-3 border-t border-gray-300 pt-3 space-y-2">
          <div className="text-sm text-gray-900">
            <strong>{plan.cambios.length}</strong> cuenta(s) se renumerarian
            {plan.intactas.length > 0 && <> · <strong>{plan.intactas.length}</strong> se quedan como estan</>}
          </div>

          <p className="text-[11px] text-gray-500">
            <strong>El orden:</strong> {plan.criterio}
          </p>

          {plan.cambios.length > 0 && (
            <div className="max-h-56 overflow-auto rounded border border-gray-200 bg-white">
              <table className="w-full text-xs">
                <thead className="bg-gray-50 border-b text-gray-600">
                  <tr><th className="px-2 py-1 text-left">Hoy</th><th className="px-2 py-1" />
                    <th className="px-2 py-1 text-left">Queda</th>
                    <th className="px-2 py-1 text-left">Cuenta</th>
                    <th className="px-2 py-1 text-right">Partidas</th></tr>
                </thead>
                <tbody className="divide-y">
                  {plan.cambios.map((c: any) => (
                    <tr key={c.id}>
                      <td className="px-2 py-1 font-mono text-gray-500">{c.de}</td>
                      <td className="px-2 py-1 text-gray-400"><ArrowRight className="w-3 h-3" /></td>
                      <td className="px-2 py-1 font-mono font-semibold text-gray-900">{c.a}</td>
                      <td className="px-2 py-1 text-gray-700 truncate max-w-[16rem]">{c.nombre}</td>
                      <td className="px-2 py-1 text-right tabular-nums text-gray-500">{c.movimientos || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {plan.choques.length > 0 && (
            <div className="text-xs text-red-700">
              <strong>{plan.choques.length} destino(s) ocupados.</strong> Por ejemplo{' '}
              <span className="font-mono">{plan.choques[0].a}</span>, que ya usa {plan.choques[0].ocupadoPor}.
            </div>
          )}

          {plan.agrupadorDistinto?.length > 0 && (
            <div className="text-xs text-amber-700">
              <strong>{plan.agrupadorDistinto.length} cuenta(s)</strong> ya tienen otro agrupador
              (p. ej. <span className="font-mono">{plan.agrupadorDistinto[0].codigo}</span> tiene{' '}
              <span className="font-mono">{plan.agrupadorDistinto[0].tiene}</span>). No se les toca.
            </div>
          )}

          <Avisos de={plan.avisos} />

          {plan.ejecutable && (
            <BotonEjecutar
              texto={`Renumerar ${plan.cambios.length} cuenta(s) ahora`}
              onClick={() => eje.mutate()}
              ocupado={eje.isPending}
              nota="En una sola transaccion: el catalogo, la configuracion que guarda el codigo como texto y el rastro de cada cambio. Si algo falla, no se aplica nada."
              error={eje.isError ? eje.error : undefined}
            />
          )}
        </div>
      )}

      {hecho && (
        <Listo>
          Se renumeraron <strong>{hecho.renumeradas}</strong> cuenta(s)
          {hecho.agrupadorPuesto > 0 && <> · agrupador puesto a <strong>{hecho.agrupadorPuesto}</strong></>}
          {hecho.referencias > 0 && <> · <strong>{hecho.referencias}</strong> referencia(s) actualizadas</>}.
        </Listo>
      )}
    </Caja>
  );
}

function PanelSeparador({ companyId, de, a }: { companyId: string; de: string; a: string }) {
  const refrescar = useRefrescar();
  const [plan, setPlan] = useState<any>(null);
  const [hecho, setHecho] = useState<any>(null);

  const sim = useMutation({
    mutationFn: () => api.normalizadorSimularSeparador(companyId, de, a),
    onSuccess: (r) => { setPlan(r.data); setHecho(null); },
  });
  const eje = useMutation({
    mutationFn: () => api.normalizadorRenumerarSeparador(companyId, de, a),
    onSuccess: (r) => { setHecho(r.data); setPlan(null); refrescar(); },
  });

  return (
    <Caja
      icono={<Replace className="w-4 h-4 text-gray-600" />}
      titulo={`Cambiar el separador a «${a}»`}
      descripcion={<>
        Cambia cómo se <em>escribe</em> cada código, no a qué cuenta apunta. Las pólizas
        no se mueven —apuntan a la cuenta por su identificador, no por el código— y el
        código agrupador del SAT se queda igual, con punto, como exige el Anexo&nbsp;24.
      </>}
      onSimular={() => sim.mutate()}
      simulando={sim.isPending}
      errorSim={sim.isError ? sim.error : undefined}
    >
      {plan && (
        <div className="mt-3 border-t border-gray-300 pt-3 space-y-2">
          <div className="text-sm text-gray-900">
            <strong>{plan.cambios.length}</strong> cuenta(s) cambiarían de código
            {plan.sinSeparador > 0 && <> y <strong>{plan.sinSeparador}</strong> se quedan igual</>}.
            {' '}La máscara pasaría de{' '}
            <span className="font-mono">{plan.mascaraAntes || '(ninguna)'}</span> a{' '}
            <span className="font-mono font-semibold">{plan.mascaraDespues}</span>.
          </div>

          {plan.cambios.length > 0 && (
            <div className="text-xs font-mono text-gray-600">
              {plan.cambios.slice(0, 4).map((c: any) => `${c.de} → ${c.a}`).join('   ·   ')}
              {plan.cambios.length > 4 && `   ·   y ${plan.cambios.length - 4} más`}
            </div>
          )}

          <Avisos de={plan.avisos} />

          {!!plan.choques.length && (
            <div className="text-sm text-red-800 bg-red-50 border border-red-200 rounded p-3">
              <strong>No se puede ejecutar.</strong> Estos códigos de destino ya están ocupados:
              <ul className="mt-1 ml-4 list-disc font-mono text-xs">
                {plan.choques.slice(0, 6).map((c: any) => (
                  <li key={c.a}>{c.de} → {c.a} — lo usa «{c.ocupadoPor}»</li>
                ))}
              </ul>
            </div>
          )}

          {plan.ejecutable && (
            <BotonEjecutar
              texto={`Renumerar ${plan.cambios.length} cuenta(s) ahora`}
              onClick={() => eje.mutate()}
              ocupado={eje.isPending}
              nota="Todo en una transacción. Queda el código anterior de cada cuenta."
              error={eje.isError ? eje.error : undefined}
            />
          )}
        </div>
      )}

      {hecho && (
        <Listo>
          Listo: <strong>{hecho.cuentas}</strong> cuenta(s) renumeradas
          {hecho.referencias > 0 && <> y <strong>{hecho.referencias}</strong> referencia(s) reenganchadas</>}.
          La máscara quedó en <span className="font-mono">{hecho.mascara}</span>.
          {!!hecho.detalle?.length && (
            <div className="text-xs mt-1 text-emerald-800">
              {hecho.detalle.map((x: any) => `${x.tabla}.${x.columna}: ${x.filas}`).join(' · ')}
            </div>
          )}
        </Listo>
      )}
    </Caja>
  );
}
