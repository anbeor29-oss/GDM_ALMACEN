/**
 * Super Admin → Herramientas de integridad contable · Normalizador del catálogo.
 *
 * ETAPA 2: DIAGNÓSTICO. Esta pantalla MIRA. No tiene un solo botón que
 * modifique el catálogo, y es a propósito: corregir exige antes simulación,
 * respaldo y autorización. Por eso el modo se anuncia arriba en vez de
 * esconderse, y por eso no hay un «Corregir todo» que invite a confiar.
 *
 * LA PREGUNTA QUE CONTESTA PRIMERO. ¿La máscara configurada de cada empresa es
 * la que de verdad usa su catálogo? Cuando no lo es, las cuentas NUEVAS se
 * numeran con una estructura que no es la del contribuyente, y nadie se entera
 * hasta que el catálogo está mezclado. Ese barrido es la pestaña de entrada
 * porque es la pregunta más barata y la más urgente.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Ruler, AlertTriangle, CheckCircle2, HelpCircle, Eye, Building2, ArrowRight,
} from 'lucide-react';
import api from '@/services/api';
import { useAuthStore } from '@/store/auth';

type Estado = 'COINCIDE' | 'DISCREPA' | 'SIN_CONFIGURAR' | 'NO_DEDUCIBLE';

interface Fila {
  companyId: string; rfc: string; nombre: string; cuentas: number;
  configurada: string | null; deducida: string | null;
  certeza: number; confiable: boolean; estado: Estado;
}

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio',
  'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

const SELLO: Record<Estado, { texto: string; clase: string }> = {
  COINCIDE:       { texto: 'Coincide',          clase: 'bg-emerald-100 text-emerald-800 border-emerald-300' },
  DISCREPA:       { texto: 'NO coincide',       clase: 'bg-red-100 text-red-800 border-red-300' },
  SIN_CONFIGURAR: { texto: 'Sin configurar',    clase: 'bg-amber-100 text-amber-800 border-amber-300' },
  NO_DEDUCIBLE:   { texto: 'No se pudo deducir', clase: 'bg-gray-100 text-gray-700 border-gray-300' },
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

export default function AdminNormalizador() {
  const { user } = useAuthStore();
  const [elegida, setElegida] = useState<Fila | null>(null);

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

  const conProblema = filas.filter((f) => f.estado === 'DISCREPA' || f.estado === 'SIN_CONFIGURAR').length;

  return (
    <div className="p-6 max-w-[1200px] space-y-5">
      <div>
        <h1 className="text-xl font-semibold text-gray-900 flex items-center gap-2">
          <Ruler className="w-5 h-5 text-blue-600" />
          Normalizador del catálogo
        </h1>
        <p className="text-sm text-gray-600 mt-1">
          Herramientas de integridad contable. Deduce la estructura que el catálogo usa de
          verdad y la compara con la que está configurada.
        </p>
      </div>

      {/* El modo, dicho de frente. */}
      <div className="flex items-start gap-3 rounded-lg border border-blue-200 bg-blue-50 p-4">
        <Eye className="w-5 h-5 text-blue-700 mt-0.5 flex-shrink-0" />
        <div className="text-sm text-blue-900">
          <strong>Modo diagnóstico: esta pantalla no modifica nada.</strong> No hay ningún botón
          que corrija, y no es un olvido. Cambiar la numeración de un catálogo pide antes una
          simulación, un respaldo y una autorización; eso llega después. Aquí se mira.
        </div>
      </div>

      {/* ── Barrido de máscaras ─────────────────────────────────────── */}
      <div>
        <div className="flex items-end gap-1">
          <div className={claseOpcion(true)}>¿La máscara configurada es la real?</div>
        </div>
        <div className="border border-blue-600 rounded-b-md rounded-tr-md bg-white p-4">
          {barrido.isLoading && <div className="text-sm text-gray-500">Leyendo los catálogos…</div>}
          {barrido.isError && (
            <div className="text-sm text-red-700">No se pudo leer el barrido.</div>
          )}

          {!barrido.isLoading && !filas.length && (
            <div className="text-sm text-gray-500">
              Ninguna empresa tiene todavía un catálogo con suficientes cuentas para deducir su
              estructura. Hacen falta al menos cinco.
            </div>
          )}

          {!!filas.length && (
            <>
              <div className={`mb-3 text-sm rounded-md p-3 border ${
                conProblema
                  ? 'bg-amber-50 border-amber-200 text-amber-900'
                  : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
                {conProblema ? (
                  <>
                    <strong>{conProblema} de {filas.length} empresa(s)</strong> están numerando sus
                    cuentas nuevas con una estructura que no es la de su catálogo. Las cuentas que ya
                    existen no se tocan; el problema es la <em>próxima</em> que se dé de alta.
                  </>
                ) : (
                  <>Las {filas.length} empresa(s) con catálogo tienen configurada la estructura que
                  de verdad usan.</>
                )}
              </div>

              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs uppercase text-gray-500 border-b">
                    <th className="py-2 pr-3">Empresa</th>
                    <th className="py-2 pr-3 text-right">Cuentas</th>
                    <th className="py-2 pr-3">Configurada</th>
                    <th className="py-2 pr-3">La que usa</th>
                    <th className="py-2 pr-3 text-right">Certeza</th>
                    <th className="py-2 pr-3"></th>
                    <th className="py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {filas.map((f) => (
                    <tr key={f.companyId} className="border-b last:border-0 hover:bg-gray-50">
                      <td className="py-2 pr-3">
                        <div className="font-medium text-gray-900">{f.rfc}</div>
                        <div className="text-xs text-gray-500 truncate max-w-[240px]">{f.nombre}</div>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{f.cuentas.toLocaleString('es-MX')}</td>
                      <td className="py-2 pr-3 font-mono text-xs">
                        {f.configurada || <span className="text-amber-700">(ninguna)</span>}
                      </td>
                      <td className="py-2 pr-3 font-mono text-xs font-semibold">{f.deducida || '—'}</td>
                      <td className="py-2 pr-3 text-right tabular-nums text-xs">
                        {Math.round(f.certeza * 100)}%
                      </td>
                      <td className="py-2 pr-3">
                        <span className={`text-xs px-2 py-0.5 rounded border ${SELLO[f.estado].clase}`}>
                          {SELLO[f.estado].texto}
                        </span>
                      </td>
                      <td className="py-2 text-right">
                        <button
                          onClick={() => setElegida(f)}
                          className="text-xs text-blue-700 hover:underline inline-flex items-center gap-1"
                        >
                          Diagnosticar <ArrowRight className="w-3 h-3" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>

              <p className="text-xs text-gray-500 mt-3">
                La <strong>certeza</strong> es qué parte del catálogo encaja en la estructura deducida.
                Por debajo del 90% no se señalan irregularidades: medirlas contra una máscara dudosa
                sólo llenaría la pantalla de falsos hallazgos.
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
