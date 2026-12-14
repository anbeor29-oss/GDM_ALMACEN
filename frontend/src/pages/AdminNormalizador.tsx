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
 * Diagnosticar no modifica nada. Cambiar el separador sí, y ese panel exige
 * simular primero.
 */
import { useState, useMemo } from 'react';
import { useMutation, useQueryClient, useQuery } from '@tanstack/react-query';
import {
  Ruler, AlertTriangle, CheckCircle2, HelpCircle, Building2, ArrowRight,
  Replace, Loader2, Search, X,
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
  String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();

/**
 * El mensaje que de verdad dijo el servidor. Un «no se pudo» a secas deja a
 * quien mira sin nada que hacer ni que contar.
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
  return e?.response?.data?.message || e?.message || 'No se pudo leer la lista de empresas.';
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
          Normalizador del cat\u00e1logo
        </h1>
        <p className="text-sm text-gray-600 mt-1">
          Herramientas de integridad contable. Se trabaja <strong>empresa por empresa</strong>:
          cada contribuyente tiene su cat\u00e1logo y su estructura.
        </p>
      </div>

      {/* \u2500\u2500 La lista de empresas \u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500\u2500 */}
      <div>
        <div className="flex items-end gap-1">
          <div className={claseOpcion(true)}>Empresas</div>
        </div>
        <div className="border border-blue-600 rounded-b-md rounded-tr-md bg-white p-4">

          {barrido.isLoading && <div className="text-sm text-gray-500">Leyendo los cat\u00e1logos\u2026</div>}

          {/* El error DICE qu\u00e9 pas\u00f3, y se muestra solo (no junto al vac\u00edo). */}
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
              {/* Buscador + \u00edndice de letras */}
              <div className="flex items-center gap-3 flex-wrap mb-3">
                <div className="relative">
                  <Search className="w-4 h-4 text-gray-400 absolute left-2 top-2.5" />
                  <input
                    value={busca}
                    onChange={(e) => setBusca(e.target.value)}
                    placeholder="Buscar por nombre o RFC\u2026"
                    className="text-sm border border-gray-300 rounded pl-8 pr-7 py-1.5 w-64 focus:outline-none focus:ring-1 focus:ring-blue-500"
                  />
                  {busca && (
                    <button onClick={() => setBusca('')} className="absolute right-2 top-2.5 text-gray-400 hover:text-gray-700">
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>

                {/* El abecedario. Las letras sin empresa salen apagadas, para que
                    se vea de un golpe d\u00f3nde hay y d\u00f3nde no. */}
                <div className="flex flex-wrap gap-0.5">
                  {'ABCDEFGHIJKLMN\u00d1OPQRSTUVWXYZ#'.split('').map((L) => {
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

              {/* El resumen, s\u00f3lo si hay algo que decidir. */}
              {!busca && (
                <div className={`mb-3 text-sm rounded-md p-3 border ${
                  pendientes
                    ? 'bg-amber-50 border-amber-200 text-amber-900'
                    : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
                  {pendientes ? (
                    <>
                      <strong>{pendientes} de {filas.length} empresa(s)</strong> est\u00e1n numerando sus
                      cuentas nuevas con una estructura que no es la de su cat\u00e1logo. Las cuentas que
                      ya existen no se tocan; el problema es la <em>pr\u00f3xima</em> que se d\u00e9 de alta.
                    </>
                  ) : (
                    <>Ninguna empresa tiene la m\u00e1scara en conflicto con su cat\u00e1logo.</>
                  )}
                </div>
              )}

              {!visibles.length && (
                <div className="text-sm text-gray-500 py-6 text-center">
                  {busca
                    ? <>Ninguna empresa coincide con \u00ab{busca}\u00bb.</>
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
                          {f.cuentas ? `${f.cuentas.toLocaleString('es-MX')} ctas` : '\u2014'}
                        </div>

                        <div className="text-xs font-mono w-44 text-right">
                          {f.deducida ? (
                            <>
                              <span className="text-gray-400">{f.configurada || '(ninguna)'}</span>
                              <span className="text-gray-300 mx-1">\u2192</span>
                              <span className="font-semibold text-gray-900">{f.deducida}</span>
                            </>
                          ) : <span className="text-gray-300">\u2014</span>}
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
                              {f.estado === 'SIN_CATALOGO' ? 'sin cat\u00e1logo' : 'muy pocas'}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ))}

              <p className="text-xs text-gray-500 mt-2">
                La columna del medio es <strong>la m\u00e1scara configurada \u2192 la que el cat\u00e1logo usa
                de verdad</strong>. Por debajo del 90% de certeza no se se\u00f1alan irregularidades:
                medirlas contra una m\u00e1scara dudosa s\u00f3lo llenar\u00eda la pantalla de falsos.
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
            {diag.isError && <div className="text-sm text-red-700">No se pudo diagnosticar.</div>}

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

                {/* Cambiar el separador. Simular primero, SIEMPRE. */}
                {d.mascaraDeducida.confiable && d.mascaraDeducida.separador !== '-' && (
                  <PanelSeparador companyId={d.empresa.id} de={d.mascaraDeducida.separador} a="-" />
                )}
                {d.mascaraDeducida.confiable && d.mascaraDeducida.separador === '-' && (
                  <PanelSeparador companyId={d.empresa.id} de="-" a="." />
                )}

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

/**
 * Cambiar el separador del catalogo: `105.01` -> `105-01`.
 *
 * SIMULAR ES OBLIGATORIO, y no por tramite: la simulacion es la que detecta los
 * codigos de destino ya ocupados y cuenta las referencias por texto que hay que
 * reescribir. Sin ella, el choque lo descubre la restriccion de unicidad a
 * media lista y el error no dice cual de las 548 cuentas fue.
 *
 * El boton de ejecutar no existe hasta que hay plan, y dice el numero.
 */
function PanelSeparador({ companyId, de, a }: { companyId: string; de: string; a: string }) {
  const qc = useQueryClient();
  const [plan, setPlan] = useState<any>(null);
  const [hecho, setHecho] = useState<any>(null);

  const sim = useMutation({
    mutationFn: () => api.normalizadorSimularSeparador(companyId, de, a),
    onSuccess: (r) => { setPlan(r.data); setHecho(null); },
  });

  const eje = useMutation({
    mutationFn: () => api.normalizadorRenumerarSeparador(companyId, de, a),
    onSuccess: (r) => {
      setHecho(r.data); setPlan(null);
      qc.invalidateQueries({ queryKey: ['normalizador-barrido'] });
      qc.invalidateQueries({ queryKey: ['normalizador-diag'] });
    },
  });

  return (
    <div className="rounded-md border border-gray-300 bg-gray-50 p-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <div className="font-medium text-gray-900 flex items-center gap-2">
            <Replace className="w-4 h-4 text-gray-600" />
            Cambiar el separador a «{a}»
          </div>
          <p className="text-xs text-gray-600 mt-1 max-w-xl">
            Cambia cómo se <em>escribe</em> cada código, no a qué cuenta apunta. Las pólizas
            no se mueven —apuntan a la cuenta por su identificador, no por el código— y el
            código agrupador del SAT se queda igual, con punto, como exige el Anexo&nbsp;24.
          </p>
        </div>
        <button
          onClick={() => sim.mutate()}
          disabled={sim.isPending}
          className="flex-shrink-0 text-sm px-3 py-1.5 rounded border border-gray-400 bg-white hover:bg-gray-100 disabled:opacity-50"
        >
          {sim.isPending ? 'Simulando…' : 'Simular'}
        </button>
      </div>

      {sim.isError && (
        <div className="mt-3 text-sm text-red-700">
          {(sim.error as any)?.response?.data?.message || 'No se pudo simular.'}
        </div>
      )}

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

          {plan.avisos.map((x: string, i: number) => (
            <div key={i} className="text-xs text-amber-900 bg-amber-50 border border-amber-200 rounded p-2">
              {x}
            </div>
          ))}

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
            <div className="flex items-center gap-3 pt-1">
              <button
                onClick={() => eje.mutate()}
                disabled={eje.isPending}
                className="text-sm px-3 py-1.5 rounded bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 inline-flex items-center gap-2"
              >
                {eje.isPending && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                {eje.isPending
                  ? 'Renumerando…'
                  : `Renumerar ${plan.cambios.length} cuenta(s) ahora`}
              </button>
              <span className="text-xs text-gray-500">
                Todo en una transacción. Queda el código anterior de cada cuenta.
              </span>
            </div>
          )}

          {eje.isError && (
            <div className="text-sm text-red-700">
              {(eje.error as any)?.response?.data?.message || 'No se pudo renumerar.'}
            </div>
          )}
        </div>
      )}

      {hecho && (
        <div className="mt-3 flex items-start gap-2 text-sm rounded-md border border-emerald-200 bg-emerald-50 p-3 text-emerald-900">
          <CheckCircle2 className="w-4 h-4 mt-0.5 flex-shrink-0" />
          <div>
            Listo: <strong>{hecho.cuentas}</strong> cuenta(s) renumeradas
            {hecho.referencias > 0 && <> y <strong>{hecho.referencias}</strong> referencia(s) reenganchadas</>}.
            La máscara quedó en <span className="font-mono">{hecho.mascara}</span>.
            {!!hecho.detalle?.length && (
              <div className="text-xs mt-1 text-emerald-800">
                {hecho.detalle.map((x: any) => `${x.tabla}.${x.columna}: ${x.filas}`).join(' · ')}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
