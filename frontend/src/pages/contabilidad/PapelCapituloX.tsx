/**
 * PapelCapituloX — el papel de trabajo del Capítulo X y del Art. 28-XXXII
 * (reforma LISR del DOF 13/11/2026, en vigor el 1-ene-2027).
 *
 * QUÉ SE VE
 * Arriba, si a la empresa le aplica el mecanismo y por qué. En medio, lo que hay
 * que capturar —lo que no está en ningún CFDI—. Abajo, el cálculo en el orden en
 * que la ley lo manda hacer: primero el tope de las deducciones, con la utilidad
 * que queda el tope de las pérdidas, y los intereses aparte.
 *
 * POR QUÉ SE CAPTURA TANTO
 * Porque inventarlo sería peor. Los intereses devengados, la deducción de
 * inversiones, las pérdidas pendientes y las excepciones del 78-E no se deducen
 * de los comprobantes, y este papel decide cuánto ISR paga una empresa grande.
 */
import { useState, useEffect } from 'react';
import { Save, AlertTriangle, Info, CheckCircle2 } from 'lucide-react';
import api from '@/services/api';

const money = (n: any) =>
  new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(Number(n) || 0);

/** Los campos que se capturan, agrupados como los piensa quien los llena. */
const CAMPOS: Array<{ grupo: string; campos: Array<{ k: string; label: string; ayuda?: string }> }> = [
  {
    grupo: 'De tu declaración del año pasado',
    campos: [
      { k: 'perdidas_pendientes', label: 'Pérdidas fiscales pendientes de amortizar' },
      { k: 'deducciones_arrastradas', label: 'Deducciones no disminuidas de ejercicios anteriores',
        ayuda: 'Art. 78-B, Apartado B: se suman a las del ejercicio ANTES de aplicar el límite.' },
      { k: 'intereses_arrastrados', label: 'Intereses netos no deducidos de ejercicios anteriores' },
      { k: 'ingresos_ultima_anual', label: 'Ingresos acumulables de la última anual',
        ayuda: 'Define si el coeficiente del pago provisional 2027 se ajusta, y con qué factor.' },
      { k: 'deducciones_ultima_anual', label: 'Deducciones autorizadas de la última anual' },
    ],
  },
  {
    grupo: 'Del ejercicio que estás calculando',
    campos: [
      { k: 'intereses_a_cargo', label: 'Intereses devengados a cargo',
        ayuda: 'Sólo los deducibles. Devengados, no pagados. Si no pasan de 20 millones, el 28-XXXII no aplica.' },
      { k: 'intereses_a_favor', label: 'Ingresos por intereses acumulados', ayuda: 'Sólo los gravados.' },
      { k: 'deduccion_inversiones', label: 'Deducción del ejercicio por inversiones',
        ayuda: 'Activos fijos, gastos y cargos diferidos y preoperativos. SUMA a la utilidad fiscal ajustada.' },
      { k: 'ptu_pagada', label: 'PTU pagada en el ejercicio' },
      { k: 'umbral_intereses', label: 'Umbral de intereses que te toca',
        ayuda: 'Vacío = los 20 millones completos. Con grupo o partes relacionadas, se reparten entre todos.' },
    ],
  },
  {
    grupo: 'Si prefieres capturarlos en vez de tomar lo que sale de los CFDI',
    campos: [
      { k: 'ingresos_acumulables', label: 'Ingresos acumulables' },
      { k: 'deducciones_autorizadas', label: 'Deducciones autorizadas' },
    ],
  },
];

export function PapelCapituloX({ d, anio, onGuardado }: { d: any; anio: number; onGuardado: () => void }) {
  const [form, setForm] = useState<Record<string, string>>({});
  const [excepciones, setExcepciones] = useState<string[]>([]);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');

  useEffect(() => {
    const c = d.captura || {};
    const next: Record<string, string> = {};
    for (const g of CAMPOS) for (const f of g.campos) {
      next[f.k] = c[f.k] === null || c[f.k] === undefined ? '' : String(c[f.k]);
    }
    setForm(next);
    setExcepciones(Array.isArray(c.excepciones) ? c.excepciones : []);
  }, [d.captura]);

  async function guardar() {
    setGuardando(true); setError(''); setOk('');
    try {
      const cuerpo: Record<string, any> = { excepciones };
      for (const g of CAMPOS) for (const f of g.campos) {
        cuerpo[f.k] = form[f.k] === '' ? null : Number(form[f.k]);
      }
      /* Estos cinco no admiten nulo: vacío significa cero. */
      for (const k of ['perdidas_pendientes', 'deducciones_arrastradas', 'intereses_arrastrados',
                       'intereses_a_cargo', 'intereses_a_favor', 'deduccion_inversiones',
                       'ptu_pagada', 'ingresos_ultima_anual', 'deducciones_ultima_anual']) {
        if (cuerpo[k] === null) cuerpo[k] = 0;
      }
      await api.guardarCapituloX(anio, cuerpo);
      setOk('Guardado. El cálculo de abajo ya es el nuevo.');
      onGuardado();
    } catch (e: any) { setError(e?.response?.data?.message || e?.message || 'No se pudo guardar.'); }
    finally { setGuardando(false); }
  }

  const Renglon = ({ label, valor, fuerte, nota }:
    { label: string; valor?: any; fuerte?: boolean; nota?: string }) => (
    <tr className="border-b border-gray-100">
      <td className={`px-3 py-1.5 ${fuerte ? 'font-semibold text-gray-900' : 'text-gray-700'}`}>
        {label}
        {nota && <div className="text-xs text-gray-500 font-normal">{nota}</div>}
      </td>
      <td className={`px-3 py-1.5 text-right tabular-nums ${fuerte ? 'font-semibold' : ''}`}>
        {valor === undefined ? '' : money(valor)}
      </td>
    </tr>
  );

  const Titulo = ({ texto }: { texto: string }) => (
    <tr className="bg-slate-100"><td colSpan={2} className="px-3 py-1.5 text-xs font-semibold text-slate-700 uppercase tracking-wide">{texto}</td></tr>
  );

  return (
    <div className="space-y-4">
      {/* ── ¿Le aplica? ── */}
      <div className={`rounded-lg border p-3 flex items-start gap-2 text-sm ${
        d.sujeto.aplica ? 'bg-amber-50 border-amber-200 text-amber-900'
                        : 'bg-emerald-50 border-emerald-200 text-emerald-900'}`}>
        {d.sujeto.aplica ? <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                         : <CheckCircle2 size={16} className="mt-0.5 shrink-0" />}
        <div>
          <b>{d.sujeto.aplica ? 'SÍ le aplica el Capítulo X.' : 'NO le aplica el Capítulo X.'}</b>{' '}
          {d.sujeto.motivo}
        </div>
      </div>

      {(d.avisos || []).map((a: string, i: number) => (
        <p key={i} className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded px-3 py-2 flex items-start gap-1.5">
          <Info size={14} className="mt-0.5 shrink-0" /> {a}
        </p>
      ))}

      {/* ── Captura ── */}
      <div className="border border-gray-200 rounded-lg">
        <div className="px-3 py-2 border-b border-gray-200 bg-gray-50 text-sm font-medium text-gray-800">
          Lo que no sale de los CFDI y hay que capturar
        </div>
        <div className="p-3 space-y-4">
          {CAMPOS.map((g) => (
            <div key={g.grupo}>
              <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{g.grupo}</div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {g.campos.map((f) => (
                  <div key={f.k}>
                    <label className="block text-xs text-gray-600 mb-1">{f.label}</label>
                    <input
                      type="number" step="0.01" min="0"
                      value={form[f.k] ?? ''}
                      onChange={(e) => setForm((p) => ({ ...p, [f.k]: e.target.value }))}
                      placeholder={f.k.startsWith('ingresos_acumulables') ? String(d.propuesto?.ingresosAcumulables ?? '')
                                 : f.k.startsWith('deducciones_autorizadas') ? String(d.propuesto?.deduccionesAutorizadas ?? '')
                                 : '0.00'}
                      className="input py-1.5 text-sm w-full text-right tabular-nums"
                    />
                    {f.ayuda && <p className="text-xs text-gray-400 mt-0.5">{f.ayuda}</p>}
                  </div>
                ))}
              </div>
            </div>
          ))}

          <div>
            <div className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              Excepciones del Art. 78-E — con cualquiera, el Capítulo X no le aplica
            </div>
            <div className="space-y-1">
              {(d.excepciones || []).map((x: any) => (
                <label key={x.clave} className="flex items-start gap-2 text-sm text-gray-700">
                  <input
                    type="checkbox" className="mt-0.5"
                    checked={excepciones.includes(x.clave)}
                    onChange={(e) => setExcepciones((p) =>
                      e.target.checked ? [...p, x.clave] : p.filter((y) => y !== x.clave))}
                  />
                  <span>{x.texto}</span>
                </label>
              ))}
            </div>
          </div>

          {error && <p className="text-sm text-rose-700 bg-rose-50 border border-rose-200 rounded px-3 py-2">{error}</p>}
          {ok && <p className="text-sm text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">{ok}</p>}

          <button onClick={guardar} disabled={guardando}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-600 text-white text-sm
                       font-medium hover:bg-blue-700 disabled:opacity-40">
            <Save size={15} /> {guardando ? 'Guardando…' : 'Guardar y recalcular'}
          </button>
        </div>
      </div>

      {/* ── El cálculo ── */}
      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <tbody>
            <Titulo texto="Determinación de la utilidad fiscal" />
            <Renglon label="Ingresos acumulables" valor={d.ingresosAcumulables} fuerte />
            <Renglon label="(−) Deducciones autorizadas del ejercicio" valor={d.deduccionesAutorizadas} />
            {Number(d.deduccionesArrastradas) > 0 &&
              <Renglon label="(+) Deducciones no disminuidas de ejercicios anteriores" valor={d.deduccionesArrastradas} />}

            <Titulo texto="Límite de las deducciones (Art. 78-B)" />
            <Renglon label="Escalón: ingresos × 0.9667" valor={d.deducciones.escalon} />
            <Renglon
              label={`Fracción aplicable: ${d.deducciones.fraccion}`}
              nota={d.deducciones.fraccion === 'I'
                ? 'Las deducciones caben en el escalón: el límite es deducciones × 0.9900.'
                : 'Las deducciones pasan el escalón: el límite es el escalón mismo.'}
            />
            <Renglon label="(=) Deducciones que SÍ se disminuyen" valor={d.deducciones.limite} fuerte />
            <Renglon label="Deducciones que se arrastran (hasta 20 ejercicios)" valor={d.deducciones.noDisminuido}
              nota="No son pérdida fiscal: la ley lo dice para efectos del Art. 57." />
            <Renglon label="(−) PTU pagada en el ejercicio" valor={d.ptuPagada} />
            <Renglon label="(=) Utilidad fiscal" valor={d.utilidadFiscal} fuerte />

            <Titulo texto="Límite de las pérdidas (Art. 78-C)" />
            <Renglon label="Tope: utilidad fiscal × 0.5000" valor={d.perdidas.limite} />
            <Renglon label="(−) Pérdidas amortizadas" valor={d.perdidas.aplicables} fuerte />
            <Renglon label="Pérdidas que quedan pendientes" valor={d.perdidas.pendientes} />

            <Titulo texto="Resultado" />
            <Renglon label="(=) Resultado fiscal" valor={d.resultadoFiscal} fuerte />
            <Renglon label={`ISR a la tasa del ${(Number(d.tasa) * 100).toFixed(0)} %`} valor={d.isr} fuerte />
            <Renglon label="ISR sin los límites del Capítulo X" valor={d.efecto.isrSinLimites} />
            <Renglon label="Lo que cuesta el mecanismo" valor={d.efecto.diferencia} fuerte />
            <Renglon label="Renta gravable para la PTU" valor={d.rentaGravablePtu}
              nota="Se determina SIN los límites (Art. 78-A, segundo párrafo): el tope no le sube la base a los trabajadores." />

            <Titulo texto={`Intereses netos (Art. 28-XXXII, ${(Number(d.intereses.porcentaje) * 100).toFixed(0)} %)`} />
            <Renglon label={d.intereses.motivo} />
            {d.intereses.aplica && <>
              <Renglon label="Intereses netos del ejercicio" valor={d.intereses.interesesNetos}
                nota="Intereses a cargo − a favor − el umbral que te toca." />
              <Renglon label="Utilidad fiscal ajustada" valor={d.intereses.utilidadFiscalAjustada}
                nota="Utilidad fiscal + intereses a cargo + deducción de inversiones." />
              <Renglon label="Límite" valor={d.intereses.limite} />
              <Renglon label="(=) Intereses NO deducibles" valor={d.intereses.noDeducibles} fuerte />
              <Renglon label="Se arrastran hasta diez ejercicios" valor={d.intereses.arrastre} />
            </>}
          </tbody>
        </table>
      </div>

      <p className="text-xs text-gray-500">
        Papel de trabajo interno. El Capítulo X entra en vigor el 01/01/2027 y el SAT todavía puede
        emitir reglas (Art. 78-F): coteja contra tu declaración antes de presentar.
      </p>
    </div>
  );
}

export default PapelCapituloX;
